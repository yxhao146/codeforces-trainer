import { ProxyAgent, fetch as undiciFetch } from 'undici';
import { config } from '../config';

const agents = new Map<string, ProxyAgent>();

export async function closeCodeforcesFetchAgents(): Promise<void> {
  const active = [...agents.values()];
  agents.clear();
  await Promise.all(active.map(agent => agent.close()));
}

export function codeforcesFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const proxy = config.networkProxy;
  if (!proxy) return fetch(url, init);
  const proxyUrl = new URL(proxy.includes('://') ? proxy : `http://${proxy}`);
  if (proxyUrl.protocol !== 'http:' && proxyUrl.protocol !== 'https:') throw new Error('Codeforces 网络代理仅支持 HTTP/HTTPS 地址。');
  let agent = agents.get(proxyUrl.href);
  if (!agent) {
    agent = new ProxyAgent(proxyUrl.href);
    agents.set(proxyUrl.href, agent);
  }
  return undiciFetch(url, { ...init, dispatcher: agent } as unknown as import('undici').RequestInit) as unknown as Promise<Response>;
}
