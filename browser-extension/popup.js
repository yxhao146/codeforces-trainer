const tokenInput = document.getElementById('token');
const status = document.getElementById('status');

chrome.storage.local.get('bridgeToken', async ({ bridgeToken }) => {
  tokenInput.value = bridgeToken || '';
  const response = await chrome.runtime.sendMessage({ type: 'status' });
  status.textContent = response.connected ? '已连接 IDE' : '尚未连接，请确认 VS Code 或 CLion 插件已启动';
  status.style.color = response.connected ? '#188038' : '#b06000';
});

document.getElementById('connect').addEventListener('click', async () => {
  const bridgeToken = tokenInput.value.trim();
  if (!/^[a-f0-9]{48}$/i.test(bridgeToken)) {
    status.textContent = '令牌格式不正确，请重新复制';
    status.style.color = '#d93025';
    return;
  }
  await chrome.storage.local.set({ bridgeToken });
  const response = await chrome.runtime.sendMessage({ type: 'reconnect' });
  status.textContent = response.connected ? '已连接 IDE' : '连接失败，请检查 VS Code 或 CLion 是否正在运行';
  status.style.color = response.connected ? '#188038' : '#d93025';
});
