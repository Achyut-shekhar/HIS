// Printing one slip (a token or a receipt) from the screen it is shown on,
// with the browser's own print (window.print()). Nothing goes in the address:
// the slip is printed from what the screen already read.
//
//   const { printing, print } = usePrint();
//   <Button onClick={() => print("token")}>Print token</Button>
//   {printing === "token" && <PrintRoot><TokenSlip ... /></PrintRoot>}
//
// print(what) renders that slip into a .his-print-root under <body> at once
// (flushSync), opens the print dialog, and removes it after (the dialog
// blocks until it closes; afterprint covers browsers where it does not).
// slip.css leaves everything else out of the printout.
import { useCallback, useEffect, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import "./slip.css";

/** The name printed at the top of every slip. */
export const SLIP_ORG = "GEIMS";

export function usePrint() {
  const [printing, setPrinting] = useState(null);
  useEffect(() => {
    const done = () => setPrinting(null);
    window.addEventListener("afterprint", done);
    return () => window.removeEventListener("afterprint", done);
  }, []);
  const print = useCallback((what) => {
    flushSync(() => setPrinting(what));
    try {
      window.print();
    } finally {
      setPrinting(null);
    }
  }, []);
  return { printing, print };
}

/** What prints: a child of <body>, hidden on screen (slip.css). */
export function PrintRoot({ children }) {
  return createPortal(<div className="his-print-root">{children}</div>, document.body);
}
