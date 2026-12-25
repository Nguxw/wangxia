// Meshy API（staging）的小客户端。密钥只从 ~/.config/meshy/staging.env 读，不打印、不落盘、不进命令行。
// 用法：node client/tools/meshy.mjs balance | actions [关键词...] | tasks <type> | rig <glb> <身高> | anim <rig任务> <动作id,动作id> <输出.glb>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
const BASE = 'https://api.staging.meshy.ai/openapi/v2/';
const key = () => { const m = readFileSync(join(homedir(), '.config/meshy/staging.env'), 'utf8').match(/^\s*MESHY_API_KEY\s*=\s*["']?([^"'\s]+)/m); if (!m) throw new Error('密钥文件里没有 MESHY_API_KEY'); return m[1]; };
export async function api(path, body) {
  const r = await fetch(new URL(path, BASE), { method: body ? 'POST' : 'GET', redirect: 'error', headers: { Authorization: `Bearer ${key()}`, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
  const t = await r.text(); if (!r.ok) throw new Error(`${r.status} ${path} ${t.slice(0, 400)}`); return JSON.parse(t);
}
export async function wait(id) { for (;;) { const t = await api('tasks/' + id); if (['SUCCEEDED', 'FAILED', 'CANCELED'].includes(t.status)) { if (t.status !== 'SUCCEEDED') throw new Error(`${id} ${t.status} ${JSON.stringify(t.task_error)}`); return t; } await new Promise((k) => setTimeout(k, 5000)); } }
export async function grab(url, path) { const r = await fetch(url); if (!r.ok) throw new Error('下载失败 ' + r.status); mkdirSync(dirname(path), { recursive: true }); const b = Buffer.from(await r.arrayBuffer()); writeFileSync(path, b); return b.length; } // 签名链接，不带密钥
const [cmd, ...a] = process.argv.slice(2);
if (cmd === 'balance') console.log(await api('balance'));
if (cmd === 'tasks') { const r = await api(`tasks?type=${a[0]}&page_size=20`); for (const t of r.data) console.log(t.id, t.type, t.status, new Date(t.created_at).toISOString(), JSON.stringify(t.input).slice(0, 160)); console.log(r.data.length, r.has_more); }
if (cmd === 'actions') {
  const r = await api('animations/library'), all = r.data ?? r;
  console.log(all.length, all[0]); for (const x of all) if (!a.length || a.some((k) => JSON.stringify(x).toLowerCase().includes(k))) console.log(x.action_id ?? x.id, x.name, x.category, x.sub_category ?? x.subcategory ?? '', x.duration ?? '');
}
if (cmd === 'rig') { const t = await api('rigging', { model_url: 'data:model/gltf-binary;base64,' + readFileSync(a[0]).toString('base64'), height_meters: Number(a[1]), ...(a[2] ? JSON.parse(a[2]) : {}) }); console.log('任务', t.id); const d = await wait(t.id); console.log(JSON.stringify(Object.keys(d.output)), d.consumed_credits ?? ''); }
if (cmd === 'anim') { const ids = a[1].split(',').map(Number); const t = await api('animations', { rig_task_id: a[0], ...(ids.length > 1 ? { action_ids: ids } : { action_id: ids[0] }) }); console.log('任务', t.id); const d = await wait(t.id); console.log(Object.keys(d.output)); const u = d.output.animation_glb_url ?? d.output.model_urls?.glb; console.log(await grab(u, a[2]), a[2]); }
