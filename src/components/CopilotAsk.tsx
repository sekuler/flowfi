import { useEffect, useRef, useState, type ReactNode } from "react";
import { shortAmount } from "../activity";
import { answered, coinIn, coinOn, NETS, netOf, question, SEND_ON, vaultOf, type Draft, type Need, type Read, type VaultKey } from "../copilotMoves";
import { Coin } from "./CopilotCoin";
import { balanceOn, gatewayOn, plain } from "./copilotFunds";
import { chainsFor, DECIMALS, type GToken } from "./gatewayChains";
import { RoundImg } from "./flowmap/MapIcon";
import { loadVaultRows, VAULT_ROWS, type VaultRow } from "./flowmap/vaultList";

// What the Copilot asks when a sentence left something open: which network, which vault, how much. The answers are
// buttons, with what the user has there next to them; typing the answer works too (copilotMoves.ts, readAnswer). When only
// one answer is possible (USDC on one network only), it goes on by itself and the card shows it.

const FIRST = 6; // networks shown before "More networks"
type Props = { need: Need; draft: Draft; address: string; live: boolean; /** `said`: what the user tapped, null when it went on by itself. */ onNext: (r: Read, said: string | null) => void };

export default function CopilotAsk({ need, draft: d, address, live, onNext }: Props) {
  const q = <p className="ffc-say">{question(need, d)}</p>;
  if (!live) return <div className="ffc-old">{question(need, d)}</div>;
  const pick = (value: Parameters<typeof answered>[2], said: string | null) => onNext(answered(d, need, value), said);
  const chip = (label: string, value: Parameters<typeof answered>[2], icon?: ReactNode) => <button key={label} type="button" onClick={() => pick(value, label)}>{icon}{label}</button>;

  const body = () => {
    if (need === "who") return null; // typed in the box below
    if (need === "amount") return d.buy ? null : <div className="ffc-chips">{chip("All of it", { part: 1 })}{chip("Half", { part: 0.5 })}</div>;
    if (need === "place") return <div className="ffc-chips">{chip(d.do === "in" ? "Into a vault on Earn" : "A vault on Earn", "earn")}{chip(d.do === "in" ? "Into my Gateway balance" : "My Gateway balance", "gateway")}</div>;
    if (need === "token" || need === "as") {
      const at = need === "as" ? d.to : d.from && d.from !== "gateway" ? d.from : undefined;
      const coins = d.place === "gateway" || d.do !== "bridge" ? ["USDC", "EURC", "cirBTC"] : at ? netOf(at).coins.map((c) => c.symbol) : ["USDC", "EURC", "cirBTC", "ETH"];
      return <div className="ffc-chips">{coins.filter((s) => !(need === "as" && d.from === d.to && s === d.token)).map((s) => chip(s, s, <Coin symbol={s} size={22} />))}</div>;
    }
    if (need === "vault") return <Vaults d={d} address={address} pick={pick} />;
    if (need === "to") {
      const all = d.place === "gateway" || d.via === "gateway" ? chainsFor(d.token as GToken).map((c) => c.key) : NETS.filter((n) => n.coins.length && n.key !== d.from && (!d.as || coinOn(n.key, d.as))).map((n) => n.key);
      return <Networks keys={all} pick={pick} />;
    }
    return <Balances need={need} d={d} address={address} pick={pick} />;
  };
  return <div className="ffc-card">{q}{body()}</div>;
}

type Pick = (value: string, said: string | null) => void;
const netIcon = (key: string, size = 22) => <RoundImg src={netOf(key).icon} name={netOf(key).name} size={size} />;

function Networks({ keys, pick }: { keys: string[]; pick: Pick }) {
  const [more, setMore] = useState(false);
  return (
    <div className="ffc-chips">
      {(more ? keys : keys.slice(0, FIRST)).map((k) => <button key={k} type="button" onClick={() => pick(k, netOf(k).name)}>{netIcon(k)}{netOf(k).name}</button>)}
      {!more && keys.length > FIRST && <button type="button" onClick={() => setMore(true)}>More networks</button>}
    </div>
  );
}

/** The networks where the user has the coin, or the parts of the Gateway balance, with how much is there. */
function Balances({ need, d, address, pick }: { need: "from" | "balance"; d: Draft; address: string; pick: Pick }) {
  const token = d.token ?? "USDC", inGateway = need === "balance";
  const [keys] = useState(() => (d.place === "gateway" || inGateway ? chainsFor(token as GToken).map((c) => c.key)
    : d.do === "send" ? SEND_ON.filter((k) => coinIn(k, token))
    : NETS.filter((n) => coinOn(n.key, token) && !(n.key === d.to && (d.as ?? token) === token)).map((n) => n.key)));
  const [found, setFound] = useState<Record<string, string | null>>({}); // null: no answer
  const [all, setAll] = useState(false);
  useEffect(() => {
    let on = true;
    const got = (k: string, v: string | null) => { if (on) setFound((f) => ({ ...f, [k]: v })); };
    if (inGateway) gatewayOn(address, token as GToken).then((b) => keys.forEach((k) => got(k, plain(b[k] ?? 0n, DECIMALS[token as GToken]))), () => keys.forEach((k) => got(k, null)));
    else for (const k of keys) balanceOn(k, token, address as `0x${string}`).then((b) => got(k, plain(b.have, b.decimals)), () => got(k, null));
    return () => { on = false; };
  }, [keys, token, address, inGateway]);

  const read = keys.every((k) => k in found), silent = keys.filter((k) => found[k] === null);
  const have = keys.filter((k) => Number(found[k] ?? 0) >= 0.000001).sort((a, b) => Number(found[b]) - Number(found[a]));
  const only = read && !silent.length && have.length === 1 ? have[0] : null;
  const went = useRef(false);
  useEffect(() => { if (only && !went.current) { went.current = true; pick(only, null); } }, [only, pick]);

  const row = (k: string) => <button key={k} type="button" className="ffc-pick" onClick={() => pick(k, netOf(k).name)}>{netIcon(k, 28)}<b>{netOf(k).name}</b><span>{found[k] === undefined ? "…" : found[k] === null ? "no answer" : `${shortAmount(found[k])} ${token}`}</span></button>;
  return (
    <div className="ffc-list">
      {have.map(row)}
      {!read && <div className="ffc-busy" role="status"><i className="ffc-spin" /><span>Looking where your {token} is...</span></div>}
      {read && !have.length && <p className="ffc-say">{silent.length ? `Couldn't find out where your ${token} is.` : inGateway ? `Your Gateway balance has no ${token} yet.` : `No ${token} found on these networks.`}</p>}
      {all ? keys.filter((k) => !have.includes(k)).map(row) : read && !inGateway && (!have.length || !!silent.length) && <div className="ffc-chips"><button type="button" onClick={() => setAll(true)}>Show the networks</button></div>}
    </div>
  );
}

function Vaults({ d, address, pick }: { d: Draft; address: string; pick: Pick }) {
  const out = d.do === "out", other = !!d.from && d.from !== "arc";
  const [rows, setRows] = useState<Record<string, Partial<VaultRow>>>({});
  useEffect(() => {
    let on = true;
    loadVaultRows(address as `0x${string}`, (k, part) => { if (on) setRows((r) => ({ ...r, [k]: { ...r[k], ...part } })); });
    return () => { on = false; };
  }, [address]);
  const list = VAULT_ROWS.filter((v) => (!d.token || v.asset === d.token) && (!other || (v.kind === "morpho" && v.asset === "USDC")));
  const read = list.every((v) => rows[v.key]?.mine !== undefined), silent = list.some((v) => rows[v.key]?.mine === null);
  const mine = (k: string) => Number(rows[k]?.mine ?? 0), shown = out ? list.filter((v) => mine(v.key) >= 0.000001) : list;
  const only = out && read && !silent && shown.length === 1 ? shown[0].key : null;
  const went = useRef(false);
  useEffect(() => { if (only && !went.current) { went.current = true; pick(only, null); } }, [only, pick]);
  return (
    <div className="ffc-list">
      {shown.map((v) => {
        const apy = rows[v.key]?.apy, name = vaultOf(v.key as VaultKey).name;
        return (
          <button key={v.key} type="button" className="ffc-pick" onClick={() => pick(v.key, name)}>
            <RoundImg src={v.logo} name={v.curator} size={28} /><b>{name}</b>
            <span>{mine(v.key) >= 0.000001 ? `you have ${shortAmount(rows[v.key]!.mine!)}` : ""}{!out && <em>{apy === undefined ? "…" : apy === null ? "" : `${(apy * 100).toFixed(2)}% APY`}</em>}</span>
          </button>
        );
      })}
      {out && !read && <div className="ffc-busy" role="status"><i className="ffc-spin" /><span>Looking into your vaults...</span></div>}
      {out && read && !shown.length && <p className="ffc-say">{silent ? "Couldn't read your vaults just now. Try again in a moment." : "You have nothing in Earn yet."}</p>}
      {!out && <p className="ffc-foot">The rates change all the time.</p>}
    </div>
  );
}
