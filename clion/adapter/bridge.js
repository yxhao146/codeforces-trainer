(() => {
  const parameters = new URLSearchParams(location.search);
  const token = parameters.get('token') || '';
  const panel = location.pathname.split('/').pop() || 'dashboard';
  let state = null;
  const pending = [];
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(`${protocol}//${location.host}/ws?token=${encodeURIComponent(token)}&panel=${encodeURIComponent(panel)}`);
  const send = message => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ message }));
    else pending.push(message);
  };
  window.acquireVsCodeApi = () => ({
    postMessage: send,
    setState: value => { state = value; return value; },
    getState: () => state
  });
  socket.addEventListener('open', () => {
    while (pending.length) send(pending.shift());
  });
  socket.addEventListener('message', event => {
    try { window.postMessage(JSON.parse(event.data), '*'); }
    catch { /* Ignore malformed host messages. */ }
  });
  socket.addEventListener('close', () => {
    const notice = document.createElement('div');
    notice.style.cssText = 'position:fixed;inset:auto 16px 16px 16px;z-index:99999;padding:12px 16px;background:#a4262c;color:white;border-radius:6px;font:13px sans-serif';
    notice.textContent = '与 CLion 的连接已断开，请重新打开 Codeforces Trainer 工具窗口。';
    document.body?.append(notice);
  });
  document.addEventListener('click', event => {
    const anchor = event.target.closest?.('a[href]');
    if (!anchor) return;
    const href = anchor.href;
    if (!/^https?:\/\//.test(href) || new URL(href).origin === location.origin) return;
    event.preventDefault();
    fetch(`/external?token=${encodeURIComponent(token)}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: href })
    }).catch(() => undefined);
  });
})();
