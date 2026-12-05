"use client";

import { useState } from "react";

import { SendIcon } from "@/components/icons";

/** The optional text field of a live lesson, for answers the learner types. */
export function TypedAnswer({
  onSend,
  onClose,
}: {
  onSend: (text: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState("");
  const text = value.trim();
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!text) return;
        onSend(text);
        setValue("");
      }}
    >
      <input
        className="min-h-12 min-w-0 flex-1 rounded-[24px] border border-line bg-paper px-4 text-base outline-none placeholder:text-muted/80 focus:border-fern focus:ring-3 focus:ring-fern/15"
        value={value}
        maxLength={4000}
        aria-label="Your answer"
        placeholder="Type your answer"
        autoFocus
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
        }}
      />
      <button
        type="submit"
        className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-ink text-paper transition-opacity hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-25"
        disabled={!text}
        aria-label="Send"
      >
        <SendIcon />
      </button>
    </form>
  );
}
