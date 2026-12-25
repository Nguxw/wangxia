/** 这台电脑在局域网里的地址 */
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';

type All = NodeJS.Dict<NetworkInterfaceInfo[]>;

/** 虚拟机、容器、VPN、苹果自己用的那些，别的设备都连不到 */
const FAKE = /^(utun|tun|tap|ppp|wg|ipsec|bridge|vmnet|vnic|docker|br-|veth|virbr|awdl|llw|anpi|ap\d|gif|stf|feth|zt|tailscale)|vEthernet|VirtualBox|VMware|Docker|WSL|Hyper-V|Tailscale|ZeroTier|TAP-|Bluetooth|蓝牙/i;
const VPN = /^(utun|tun|tap|ppp|wg|ipsec|tailscale)|VPN|TAP-/i;

const v4 = (list: NetworkInterfaceInfo[] | undefined) => (list ?? []).filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map((a) => a.address);

/** 最像 Wi-Fi 或网线的排最前 */
export function addresses(all: All = networkInterfaces()): string[] {
  const rank = (name: string, ip: string) => (/^(en|eth|wl)|Wi-?Fi|WLAN|以太网|Ethernet/i.test(name) ? 0 : 2) + (/^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(ip) ? 0 : 1);
  return Object.entries(all)
    .filter(([name]) => !FAKE.test(name))
    .flatMap(([name, list]) => v4(list).map((ip) => ({ ip, r: rank(name, ip) })))
    .sort((a, b) => a.r - b.r)
    .map((x) => x.ip);
}

export const vpnOn = (all: All = networkInterfaces()): boolean => Object.entries(all).some(([name, list]) => VPN.test(name) && v4(list).length > 0);
