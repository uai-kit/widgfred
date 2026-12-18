import { Check, Copy, Plus, Smartphone, Unlink, X } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { api, type DeviceInfo, type PairingCode } from "../api.ts";
import { countdown, isExpired, parsePairUrl, timeAgo } from "../lib/format.ts";
import { EmptyState, ErrorBanner, Spinner } from "../ui/Common.tsx";
import { errorMessage, useClock, usePolling } from "../ui/hooks.ts";
import { copyToClipboard, COPY_FAILED } from "../ui/clipboard.ts";
import { CancelButton, Modal, useConfirm } from "../ui/Modal.tsx";
import { useToast } from "../ui/Toast.tsx";

export function DevicesPage() {
  const toast = useToast();
  const devices = usePolling((signal) => api.devices(signal), 5000);
  const now = useClock(1000);
  const [pairing, setPairing] = useState(false);
  const { ask, dialog } = useConfirm();

  const unpair = async (d: DeviceInfo) => {
    const ok = await ask({
      title: `Unpair “${d.name}”?`,
      message: "Its widgets stop updating and the app returns to the pairing screen. You can pair it again later.",
      confirmLabel: "Unpair device", destructive: true,
    });
    if (!ok) return;
    try {
      await api.deleteDevice(d.id);
      toast.push("success", `Unpaired “${d.name}”.`);
      devices.reload();
    } catch (e) {
      toast.push("error", errorMessage(e));
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Devices</h1>
          <p className="muted">iPhones paired with this account. Published widgets are pushed to them when data changes.</p>
        </div>
        <button className="btn btn-primary btn-large" onClick={() => setPairing(true)}><Plus size={16} /> Add device</button>
      </div>

      <ErrorBanner error={devices.error} onRetry={devices.reload} />
      {devices.loading && !devices.data && <Spinner label="Loading devices…" />}

      {devices.data && devices.data.length === 0 && (
        <EmptyState title="No devices paired" action={<button className="btn btn-primary" onClick={() => setPairing(true)}><Smartphone size={15} /> Add your first device</button>}>
          Install the widgfred app on an iPhone, then scan the QR code shown by “Add device”.
        </EmptyState>
      )}

      {devices.data && devices.data.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Device</th><th>Model</th><th>iOS</th><th>App</th><th>Last seen</th>
                <th title="Widget push token (iOS 26+)">Widget push</th><th title="Background push token (fallback)">APNs</th><th>Pushes sent / failed</th><th />
              </tr>
            </thead>
            <tbody>
              {devices.data.map((d) => (
                <tr key={d.id}>
                  <td><strong>{d.name}</strong><div className="muted small">paired {timeAgo(d.pairedAt, now)}</div></td>
                  <td>{d.model}</td>
                  <td>{d.osVersion}</td>
                  <td>{d.appVersion}</td>
                  <td>{timeAgo(d.lastSeenAt, now)}</td>
                  <td><Tick ok={d.tokens.widget} /></td>
                  <td><Tick ok={d.tokens.apns} /></td>
                  <td>
                    <span className="ok-text">{d.push.sent}</span> / <span className={d.push.failed > 0 ? "err-text" : "muted"}>{d.push.failed}</span>
                    {d.push.lastSentAt && <div className="muted small">last {timeAgo(d.push.lastSentAt, now)}</div>}
                  </td>
                  <td className="right"><button className="btn btn-small btn-danger-ghost" onClick={() => void unpair(d)}><Unlink size={13} /> Unpair</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pairing && <PairDialog knownIds={new Set(devices.data?.map((d) => d.id))} devices={devices.data} onClose={() => setPairing(false)} />}
      {dialog}
    </div>
  );
}

function Tick({ ok }: { ok: boolean }) {
  return ok ? <span className="tick tick-ok" title="registered"><Check size={14} /></span> : <span className="tick tick-no" title="missing"><X size={14} /></span>;
}

function PairDialog({ knownIds, devices, onClose }: { knownIds: Set<string>; devices?: DeviceInfo[]; onClose: () => void }) {
  const [code, setCode] = useState<PairingCode>();
  const [error, setError] = useState<Error>();
  const [qr, setQr] = useState<string>();
  const [copied, setCopied] = useState(false);
  const toast = useToast();
  const initial = useRef(knownIds);
  const now = useClock(1000);

  const copyCode = async (text: string) => {
    if (await copyToClipboard(text)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } else {
      toast.push("error", COPY_FAILED);
    }
  };

  const generate = () => {
    setCode(undefined);
    setQr(undefined);
    setError(undefined);
    api.createPairingCode().then(setCode).catch((e: Error) => setError(e));
  };
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return; // StrictMode runs effects twice in dev: create one code only
    started.current = true;
    generate();
  }, []);

  useEffect(() => {
    if (!code) return;
    let live = true;
    QRCode.toDataURL(code.pairUrl, { width: 240, margin: 1, errorCorrectionLevel: "M" }).then((url) => live && setQr(url));
    return () => {
      live = false;
    };
  }, [code]);

  const paired = devices?.find((d) => !initial.current.has(d.id));
  const expired = code ? isExpired(code.expiresAt, now) : false;
  const api_ = code ? parsePairUrl(code.pairUrl).api : null;

  return (
    <Modal title="Add a device" onClose={onClose} size="wide" footer={paired ? undefined : <CancelButton label="Close" />}>
      {error && <ErrorBanner error={error} onRetry={generate} />}
      {!code && !error && <Spinner label="Creating a pairing code…" />}
      {paired && (
        <div className="paired-success">
          <Check size={28} />
          <div><strong>{paired.name} is paired.</strong><div className="muted">{paired.model} · iOS {paired.osVersion}</div></div>
          <button className="btn btn-primary" onClick={onClose}>Done</button>
        </div>
      )}
      {code && !paired && (
        <div className="pair">
          <ol className="steps">
            <li>Open the <strong>widgfred</strong> app on your iPhone.</li>
            <li>Scan this QR code, or type the code below.</li>
            <li>Wait a moment: this window confirms when the phone connects.</li>
          </ol>
          <div className="pair-main">
            <div className={`qr${expired ? " is-expired" : ""}`}>{qr ? <img src={qr} alt="Pairing QR code" width={240} height={240} /> : <Spinner />}</div>
            <div className="pair-side">
              <div className="muted small">Pairing code</div>
              <div className="code" aria-label="Pairing code">{code.code}</div>
              <button className="btn btn-small" onClick={() => void copyCode(code.code)}>
                {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? "Copied" : "Copy code"}
              </button>
              {expired ? (
                <div className="err-text">Expired. <button className="link-btn" onClick={generate}>Create a new code</button></div>
              ) : (
                <div className="muted">Expires in <strong className="mono">{countdown(code.expiresAt, now)}</strong></div>
              )}
              {api_ && (
                <div>
                  <div className="muted small">API URL (if the app asks for it)</div>
                  <code className="api-url">{api_}</code>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
