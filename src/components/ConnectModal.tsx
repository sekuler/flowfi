import type { EIP1193Provider } from "viem";
import WalletConnect from "./WalletConnect";

interface Props {
  onClose: () => void;
  onConnected: (provider: EIP1193Provider, address: string, walletName: string) => void;
}

const INK = "#16151C";
const MUTED = "#5E5B6B";

export default function ConnectModal({ onClose, onConnected }: Props) {
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 100, background: "rgba(17,24,39,0.45)", backdropFilter: "blur(3px)", display: "flex", alignItems: "center", justifyContent: "center", padding: "1rem" }}>
      <div role="dialog" aria-modal="true" aria-label="Connect to FlowFi" onClick={(e) => e.stopPropagation()}
        style={{ width: "100%", maxWidth: 440, background: "#FFFFFF", borderRadius: 24, padding: "1.75rem", boxShadow: "0 24px 60px rgba(17,24,39,0.25)", maxHeight: "90vh", overflowY: "auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18 }}>
          <div>
            <div style={{ fontSize: 18, fontWeight: 700, color: INK }}>Connect to FlowFi</div>
            <div style={{ fontSize: 12.5, color: MUTED, marginTop: 2 }}>Connect your own wallet to use FlowFi.</div>
          </div>
          <button onClick={onClose} aria-label="Close" style={{ background: "#F3F4F6", border: "none", borderRadius: 999, width: 32, height: 32, fontSize: 16, color: "#4B5563", cursor: "pointer", flexShrink: 0 }}>×</button>
        </div>

        <div style={{ display: "flex", justifyContent: "center" }}>
          <WalletConnect onConnected={onConnected} />
        </div>
      </div>
    </div>
  );
}
