"use client";

import { useEffect } from "react";

import { Button } from "@/components/ui/Button";

// Reloads the page the member was opening; it also happens by itself when
// the browser says the network is back (FR-57).
export function TryAgainButton() {
  useEffect(() => {
    const back = () => window.location.reload();
    window.addEventListener("online", back);
    return () => window.removeEventListener("online", back);
  }, []);
  return <div className="mt-8">
    <Button type="button" variant="primary" className="min-h-[54px] px-[22px] text-[1.0625rem]" onClick={() => window.location.reload()}>Try again</Button>
  </div>;
}
