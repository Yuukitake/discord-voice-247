import 'dotenv/config';
import {
  ActivityType,
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
} from 'discord.js';
import { commandDefinitions } from './commands.js';
import { startKeepAlive } from './keepalive.js';
import { createVoiceManager } from './voiceManager.js';

const token = (process.env.DISCORD_TOKEN || '').trim();
if (!token) {
  console.error('[Boot] Missing DISCORD_TOKEN environment variable.');
  process.exit(1);
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
});

const voiceManager = createVoiceManager(client);

const keepAlive = startKeepAlive({
  getStatus: () => ({
    botReady: client.isReady(),
    botTag: client.user?.tag || null,
    uptimeSeconds: Math.floor(process.uptime()),
    voiceRooms: voiceManager.getSummary(),
  }),
  onHeartbeat: async () => {
    await voiceManager.ensureAllConnected();
  },
});

async function registerSlashCommands() {
  const guildId = (process.env.GUILD_ID || '').trim();
  if (guildId) {
    const guild = await client.guilds.fetch(guildId);
    await guild.commands.set(commandDefinitions);
    console.log(`[Commands] Registered ${commandDefinitions.length} guild commands in ${guild.name}`);
    return;
  }

  await client.application.commands.set(commandDefinitions);
  console.log(`[Commands] Registered ${commandDefinitions.length} global commands`);
}

async function tryAutoJoinOnBoot() {
  const channelId = (process.env.AUTO_JOIN_CHANNEL_ID || '').trim();
  if (!channelId) return;

  try {
    const channel = await client.channels.fetch(channelId);
    await voiceManager.joinChannel(channel);
    console.log(`[Voice] Auto-joined configured channel ${channel.name} (${channel.id})`);
  } catch (err) {
    console.warn(`[Voice] Auto-join failed for ${channelId}: ${err?.message || err}`);
  }
}

client.once(Events.ClientReady, async (readyClient) => {
  console.log(`[Bot] Logged in as ${readyClient.user.tag}`);
  readyClient.user.setActivity('voice 24/7', { type: ActivityType.Listening });

  try {
    await registerSlashCommands();
  } catch (err) {
    console.error('[Commands] Failed to register slash commands:', err);
  }

  await tryAutoJoinOnBoot();
});

client.on(Events.VoiceStateUpdate, (oldState, newState) => {
  voiceManager.handleBotVoiceStateUpdate(oldState, newState);
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  if (!interaction.inGuild()) {
    await interaction.reply({
      content: 'Lệnh này chỉ dùng được trong server Discord.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  try {
    if (interaction.commandName === 'join') {
      await interaction.deferReply();

      let targetChannel = interaction.options.getChannel('room');
      if (!targetChannel) {
        const member = await interaction.guild.members.fetch(interaction.user.id);
        targetChannel = member.voice?.channel || null;
      }

      if (!targetChannel) {
        await interaction.editReply(
          'Bạn chưa vào phòng voice nào cả. Hãy chui vào 1 phòng trước hoặc chọn ở mục `room` nhé!'
        );
        return;
      }

      await voiceManager.joinChannel(targetChannel);
      await interaction.editReply(
        `Đã vào <#${targetChannel.id}> và bật chế độ treo 24/7 (tự kết nối lại nếu rớt).`
      );
      return;
    }

    if (interaction.commandName === 'leave') {
      const left = voiceManager.leaveGuild(interaction.guildId);
      await interaction.reply(
        left
          ? 'Đã rời khỏi voice channel và tắt chế độ tự kết nối lại.'
          : 'Bot hiện không đứng trong phòng voice nào ở server này.'
      );
      return;
    }

    if (interaction.commandName === 'status') {
      const rooms = voiceManager.getSummary();
      const ka = keepAlive.getState();
      const uptimeMins = Math.floor(process.uptime() / 60);
      const roomLines =
        rooms.length > 0
          ? rooms.map((r) => `- <#${r.channelId}> (\`${r.status}\`)`).join('\n')
          : '- Chưa treo phòng nào';

      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        content: [
          `**Bot:** ${client.user?.tag} | **Uptime:** ${uptimeMins} phút`,
          `**Voice rooms:**\n${roomLines}`,
          `**Keep-Alive:** mỗi ${ka.intervalMinutes} phút | Target: ${
            ka.pingTarget || 'local heartbeat'
          }`,
          `**Last self-ping:** ${
            ka.lastPingAt ? `${ka.lastPingAt} (${ka.lastPingStatus})` : 'chưa tới lượt đầu tiên'
          }`,
        ].join('\n'),
      });
    }
  } catch (err) {
    console.error(`[Interaction] Error in /${interaction.commandName}:`, err);
    const message = err?.message || 'Có lỗi xảy ra khi xử lý lệnh.';
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(`Lỗi: ${message}`).catch(() => {});
    } else {
      await interaction
        .reply({ content: `Lỗi: ${message}`, flags: MessageFlags.Ephemeral })
        .catch(() => {});
    }
  }
});

client.on('error', (err) => {
  console.error('[Bot] Client error:', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[Process] Unhandled rejection:', reason);
});

async function shutdown(signal) {
  console.log(`[Boot] Received ${signal}, shutting down cleanly...`);
  voiceManager.destroyAll();
  await keepAlive.stop();
  client.destroy();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

client.login(token).catch((err) => {
  console.error('[Boot] Discord login failed:', err);
  process.exit(1);
});
