/** Shared layout for thermal receipts (58 mm or 80 mm). */
export function ReceiptShell({ widthMm, children }: { widthMm: number; children: React.ReactNode }) {
  const width = widthMm === 58 ? "54mm" : "74mm";
  return (
    <div className="bg-white">
      <style>{`
        @page { size: ${widthMm}mm auto; margin: 2mm; }
        body { background: white; }
        .receipt { width: ${width}; font-family: "Consolas", "Courier New", monospace; font-size: ${widthMm === 58 ? 10 : 11.5}px; line-height: 1.3; color: #000; }
        .receipt table { width: 100%; border-collapse: collapse; }
        .receipt td { padding: 0; vertical-align: top; }
        .receipt .r { text-align: right; }
        .receipt .c { text-align: center; }
        .receipt hr { border: 0; border-top: 1px dashed #000; margin: 4px 0; }
        .receipt .big { font-size: 1.25em; font-weight: bold; }
      `}</style>
      <div className="receipt mx-auto p-1">{children}</div>
    </div>
  );
}

export function ReceiptHeader({ s }: { s: { pharmacyName: string; address: string; phone: string; licenceNo: string } }) {
  return (
    <div className="c">
      <div className="big">{s.pharmacyName}</div>
      {s.address && <div>{s.address}</div>}
      {s.phone && <div>Ph: {s.phone}</div>}
      {s.licenceNo && <div>Licence: {s.licenceNo}</div>}
    </div>
  );
}
