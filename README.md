# Discord Voice 24/7 Bot

Bot Discord siêu nhẹ dùng `discord.js` + `@discordjs/voice` để gọi vào voice channel bằng slash command và treo 24/7, kèm HTTP server + script tự ping mỗi 11 phút cho Render Free.

## Slash Commands

- `/join [room]`: Gọi bot vào phòng voice (bỏ trống `room` thì bot tự chui vào phòng bạn đang ngồi) và giữ kết nối 24/7 (tự reconnect nếu rớt).
- `/leave`: Cho bot rời phòng và tắt tự kết nối lại.
- `/status`: Xem uptime, phòng đang treo và trạng thái tự ping 11 phút.

## Chuẩn bị Bot trên Discord Developer Portal

1. Vào [Discord Developer Portal](https://discord.com/developers/applications) -> **New Application** -> vào tab **Bot** -> bấm **Reset Token** để lấy `DISCORD_TOKEN`.
2. Không cần bật bất kỳ Privileged Intents nào (bot chỉ dùng `Guilds` và `GuildVoiceStates`).
3. Vào **OAuth2 -> URL Generator**:
   - **Scopes**: tick `bot` và `applications.commands`
   - **Bot Permissions**: tick `View Channels`, `Connect`, `Send Messages`
   - Mở link mời bot vào server.

## Chạy thử ở máy (Local)

```bash
cp .env.example .env
# Điền DISCORD_TOKEN vào file .env
npm install
npm start
```

## Deploy lên Render (Free Tier)

1. Push thư mục này lên GitHub (file `.gitignore` đã chặn `.env` và `node_modules`).
2. Trên Render, chọn **New + -> Web Service** (chọn **Web Service**, không chọn Background Worker).
3. Cấu hình:
   - **Runtime**: `Node`
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: `Free`
4. Vào mục **Environment Variables**, thêm:
   - `DISCORD_TOKEN`: token bot Discord của bạn
   - *(Khuyên dùng)* `AUTO_JOIN_CHANNEL_ID`: ID phòng voice (chuột phải vào voice channel -> Copy Channel ID) để mỗi lần Render restart container thì bot tự chui lại vào phòng luôn.
   - *(Tuỳ chọn)* `GUILD_ID`: ID server nếu muốn slash command cập nhật ngay lập tức thay vì đợi global sync.
   - *(Tuỳ chọn)* `PING_INTERVAL_MINUTES`: mặc định `11`.
5. Render tự cấp biến `RENDER_EXTERNAL_URL`, nên cứ mỗi **11 phút** bot sẽ tự `GET ${RENDER_EXTERNAL_URL}/health` để reset bộ đếm ngủ đông 15 phút của Render.

> **Mẹo bất tử hơn nữa**: Nếu muốn phòng hờ trường hợp Render restart hoặc app tự crash giữa đêm không tự dậy được, tạo thêm 1 monitor miễn phí trên `cron-job.org` hoặc `UptimeRobot` gọi `GET https://<ten-app>.onrender.com/health` mỗi 10 phút.
