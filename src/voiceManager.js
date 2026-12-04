import {
  VoiceConnectionStatus,
  entersState,
  getVoiceConnection,
  joinVoiceChannel,
} from '@discordjs/voice';
import { ChannelType, PermissionFlagsBits } from 'discord.js';

const RECONNECT_DELAYS_MS = [5_000, 15_000, 30_000, 60_000];

export function createVoiceManager(client) {
  /** @type {Map<string, { guildId: string, channelId: string, intentionallyLeft: boolean, retryCount: number, reconnectTimer: NodeJS.Timeout | null }>} */
  const targets = new Map();

  function clearTimer(target) {
    if (target?.reconnectTimer) {
      clearTimeout(target.reconnectTimer);
      target.reconnectTimer = null;
    }
  }

  function safeDestroy(connection) {
    try {
      if (connection && connection.state.status !== VoiceConnectionStatus.Destroyed) {
        connection.destroy();
      }
    } catch {
      // Ignore already destroyed connection
    }
  }

  function validateJoinableChannel(channel) {
    if (!channel) {
      throw new Error('Không tìm thấy voice channel.');
    }
    if (
      channel.type !== ChannelType.GuildVoice &&
      channel.type !== ChannelType.GuildStageVoice
    ) {
      throw new Error('Channel này không phải Voice hoặc Stage channel.');
    }

    const me = channel.guild.members.me;
    if (me) {
      const perms = channel.permissionsFor(me);
      if (!perms?.has(PermissionFlagsBits.ViewChannel)) {
        throw new Error(`Bot không có quyền xem kênh **${channel.name}** (View Channel).`);
      }
      if (!perms?.has(PermissionFlagsBits.Connect)) {
        throw new Error(`Bot không có quyền vào kênh **${channel.name}** (Connect).`);
      }
    }
  }

  function scheduleRejoin(guildId) {
    const target = targets.get(guildId);
    if (!target || target.intentionallyLeft || target.reconnectTimer) {
      return;
    }

    const delay =
      RECONNECT_DELAYS_MS[Math.min(target.retryCount, RECONNECT_DELAYS_MS.length - 1)];
    target.retryCount += 1;

    console.log(
      `[Voice] Scheduling rejoin for guild ${guildId} -> channel ${target.channelId} in ${delay / 1000}s (attempt ${target.retryCount})`
    );

    target.reconnectTimer = setTimeout(async () => {
      target.reconnectTimer = null;
      const latest = targets.get(guildId);
      if (!latest || latest.intentionallyLeft) return;

      try {
        const channel = await client.channels.fetch(latest.channelId);
        await joinChannel(channel);
      } catch (err) {
        console.warn(`[Voice] Rejoin failed for ${latest.channelId}: ${err?.message || err}`);
        // Stop permanent retry only if channel itself no longer exists
        if (err?.code === 10003) {
          console.warn(`[Voice] Channel ${latest.channelId} deleted; clearing target.`);
          targets.delete(guildId);
          return;
        }
        scheduleRejoin(guildId);
      }
    }, delay);
  }

  function attachListeners(connection, guildId) {
    connection.on('error', (err) => {
      console.warn(`[Voice] Connection error in guild ${guildId}:`, err?.message || err);
    });

    connection.on(VoiceConnectionStatus.Ready, () => {
      const target = targets.get(guildId);
      if (target) {
        target.retryCount = 0;
        clearTimer(target);
      }
      console.log(`[Voice] Connected & Ready in guild ${guildId}`);
    });

    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      const target = targets.get(guildId);
      if (!target || target.intentionallyLeft) return;

      try {
        // Give discord.js 5s to see if it's a normal voice server/region switch
        await Promise.race([
          entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
          entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
        ]);
      } catch {
        // Hard disconnect: tear down old connection and schedule rejoin
        safeDestroy(connection);
        scheduleRejoin(guildId);
      }
    });

    connection.on(VoiceConnectionStatus.Destroyed, () => {
      const target = targets.get(guildId);
      if (target && !target.intentionallyLeft && !target.reconnectTimer) {
        scheduleRejoin(guildId);
      }
    });
  }

  async function joinChannel(channel) {
    validateJoinableChannel(channel);

    const guildId = channel.guild.id;
    const prev = targets.get(guildId);
    clearTimer(prev);

    targets.set(guildId, {
      guildId,
      channelId: channel.id,
      intentionallyLeft: false,
      retryCount: prev?.retryCount ?? 0,
      reconnectTimer: null,
    });

    const existing = getVoiceConnection(guildId);
    if (
      existing &&
      existing.joinConfig.channelId === channel.id &&
      existing.state.status === VoiceConnectionStatus.Ready
    ) {
      return existing;
    }

    if (existing) {
      safeDestroy(existing);
    }

    const connection = joinVoiceChannel({
      channelId: channel.id,
      guildId,
      adapterCreator: channel.guild.voiceAdapterCreator,
      selfDeaf: true,
      selfMute: true,
    });

    attachListeners(connection, guildId);

    try {
      await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
    } catch (err) {
      if (!prev) {
        targets.delete(guildId);
      }
      safeDestroy(connection);
      throw new Error(`Không kết nối kịp vào voice channel **${channel.name}** (${err?.message || err}).`);
    }

    // If Stage channel, try unsuppressing quietly if allowed
    if (channel.type === ChannelType.GuildStageVoice) {
      try {
        if (channel.guild.members.me?.voice?.suppress) {
          await channel.guild.members.me.voice.setSuppressed(false);
        }
      } catch {
        // Ignore if bot does not have stage moderator permissions
      }
    }

    return connection;
  }

  function leaveGuild(guildId) {
    const target = targets.get(guildId);
    if (target) {
      target.intentionallyLeft = true;
      clearTimer(target);
      targets.delete(guildId);
    }

    const existing = getVoiceConnection(guildId);
    if (!existing && !target) {
      return false;
    }

    safeDestroy(existing);
    return true;
  }

  function handleBotVoiceStateUpdate(oldState, newState) {
    if (!client.user || newState.id !== client.user.id) return;
    const target = targets.get(newState.guild.id);
    if (!target || target.intentionallyLeft) return;

    // Follow along if an admin moves the bot to another voice channel
    if (newState.channelId && newState.channelId !== target.channelId) {
      console.log(
        `[Voice] Bot moved in guild ${newState.guild.id}: ${target.channelId} -> ${newState.channelId}`
      );
      target.channelId = newState.channelId;
    }
  }

  async function ensureAllConnected() {
    for (const [guildId, target] of targets.entries()) {
      if (target.intentionallyLeft || target.reconnectTimer) continue;

      const conn = getVoiceConnection(guildId);
      const status = conn?.state?.status;
      if (
        status === VoiceConnectionStatus.Ready ||
        status === VoiceConnectionStatus.Connecting ||
        status === VoiceConnectionStatus.Signalling
      ) {
        continue;
      }

      try {
        const channel = await client.channels.fetch(target.channelId);
        await joinChannel(channel);
      } catch (err) {
        console.warn(`[Voice] Heartbeat rejoin failed for ${target.channelId}:`, err?.message || err);
        scheduleRejoin(guildId);
      }
    }
  }

  function getSummary() {
    const rooms = [];
    for (const [guildId, target] of targets.entries()) {
      const conn = getVoiceConnection(guildId);
      rooms.push({
        guildId,
        channelId: target.channelId,
        status: conn?.state?.status || 'disconnected',
      });
    }
    return rooms;
  }

  function destroyAll() {
    for (const [guildId, target] of targets.entries()) {
      target.intentionallyLeft = true;
      clearTimer(target);
      safeDestroy(getVoiceConnection(guildId));
    }
    targets.clear();
  }

  return {
    joinChannel,
    leaveGuild,
    handleBotVoiceStateUpdate,
    ensureAllConnected,
    getSummary,
    destroyAll,
  };
}
