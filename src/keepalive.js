import http from 'node:http';

/**
 * Starts the HTTP healthcheck server required by Render Web Services
 * and runs the periodic 11-minute self-ping + heartbeat hook.
 */
export function startKeepAlive({ getStatus, onHeartbeat } = {}) {
  const port = Number(process.env.PORT) || 3000;
  const intervalMinutes = Math.max(1, Number(process.env.PING_INTERVAL_MINUTES) || 11);
  const intervalMs = intervalMinutes * 60 * 1000;
  const rawBaseUrl = (process.env.KEEPALIVE_URL || process.env.RENDER_EXTERNAL_URL || '').trim();
  const baseUrl = rawBaseUrl ? rawBaseUrl.replace(/\/+$/, '') : '';

  const state = {
    startedAt: new Date().toISOString(),
    intervalMinutes,
    pingTarget: baseUrl ? `${baseUrl}/health` : null,
    lastPingAt: null,
    lastPingStatus: null,
    lastPingError: null,
  };

  const server = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    if (req.method === 'GET' && (reqPath === '/' || reqPath === '/health')) {
      const botStatus = typeof getStatus === 'function' ? getStatus() : {};
      const payload = {
        ok: true,
        service: 'discord-voice-247',
        now: new Date().toISOString(),
        keepAlive: {
          startedAt: state.startedAt,
          intervalMinutes: state.intervalMinutes,
          lastPingAt: state.lastPingAt,
          lastPingStatus: state.lastPingStatus,
        },
        ...botStatus,
      };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(payload));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: 'Not found' }));
  });

  server.listen(port, '0.0.0.0', () => {
    console.log(`[KeepAlive] HTTP server listening on 0.0.0.0:${port}`);
    if (state.pingTarget) {
      console.log(`[KeepAlive] Self-ping armed: every ${intervalMinutes}m -> ${state.pingTarget}`);
    } else {
      console.log(
        `[KeepAlive] No KEEPALIVE_URL or RENDER_EXTERNAL_URL set; running local ${intervalMinutes}m heartbeat only.`
      );
    }
  });

  async function runTick() {
    if (state.pingTarget) {
      try {
        const res = await fetch(state.pingTarget, {
          method: 'GET',
          headers: { 'user-agent': 'discord-voice-247-keepalive/1.0' },
          signal: AbortSignal.timeout(15_000),
        });
        state.lastPingAt = new Date().toISOString();
        state.lastPingStatus = res.status;
        state.lastPingError = null;
        console.log(`[KeepAlive] Self-ping OK (${res.status}) at ${state.lastPingAt}`);
      } catch (err) {
        state.lastPingAt = new Date().toISOString();
        state.lastPingStatus = 'ERROR';
        state.lastPingError = err?.message || String(err);
        console.warn(`[KeepAlive] Self-ping failed: ${state.lastPingError}`);
      }
    }

    if (typeof onHeartbeat === 'function') {
      try {
        await onHeartbeat();
      } catch (err) {
        console.warn('[KeepAlive] Heartbeat hook error:', err?.message || err);
      }
    }
  }

  const timer = setInterval(runTick, intervalMs);

  return {
    getState: () => ({ ...state }),
    stop: () => {
      clearInterval(timer);
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
