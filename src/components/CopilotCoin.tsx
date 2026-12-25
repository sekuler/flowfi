import { coinOn, netOf } from "../copilotMoves";
import { CoinIcon, RoundImg } from "./flowmap/MapIcon";

/** A coin with the network it is on in its corner. */
export function Coin({ symbol, net, size = 38 }: { symbol: string; net?: string; size?: number }) {
  const n = net ? netOf(net) : null;
  return <span className="ffc-coin"><CoinIcon symbol={symbol} icon={net ? coinOn(net, symbol)?.logo : null} size={size} />{n && <i><RoundImg src={n.icon} name={n.name} size={Math.round(size * 0.42)} /></i>}</span>;
}
