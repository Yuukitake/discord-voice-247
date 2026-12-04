import { ChannelType, SlashCommandBuilder } from 'discord.js';

export const commandDefinitions = [
  new SlashCommandBuilder()
    .setName('join')
    .setDescription('Gọi bot vào voice channel và treo 24/7')
    .addChannelOption((option) =>
      option
        .setName('room')
        .setDescription('Chọn phòng voice (bỏ trống sẽ tự vào phòng bạn đang ngồi)')
        .addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice)
        .setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName('leave')
    .setDescription('Cho bot rời khỏi voice channel và tắt tự kết nối lại'),

  new SlashCommandBuilder()
    .setName('status')
    .setDescription('Xem trạng thái bot, phòng đang treo và lịch tự ping Render'),
].map((cmd) => cmd.toJSON());
