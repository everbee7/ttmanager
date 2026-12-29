import * as Dialog from "@radix-ui/react-dialog";
import Fuse from "fuse.js";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

type Command = { label: string; hint: string; run: () => void };

export function CommandPalette({ open, onOpenChange, weeklyPlan }: { open: boolean; onOpenChange: (open: boolean) => void; weeklyPlan: boolean }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const commands = useMemo<Command[]>(() => [
    { label: "Add task", hint: "Create a new task", run: () => navigate("/tasks?add=task") },
    { label: "Add time period", hint: "Create a new timeline block", run: () => navigate("/timeline?add=period") },
    { label: "Go to Today", hint: "Open dashboard", run: () => navigate("/") },
    ...(weeklyPlan ? [{ label: "Go to Weekly plan", hint: "Weekly and daily plans", run: () => navigate("/plan") }] : []),
    { label: "Go to Timeline", hint: "Open day planner", run: () => navigate("/timeline") },
    { label: "Go to Tasks", hint: "Open task manager", run: () => navigate("/tasks") },
    { label: "Open Reminders", hint: "Clock: recurring reminders", run: () => navigate("/reminders") },
    { label: "Open Work log", hint: "See logged working hours", run: () => navigate("/worklog") },
    { label: "Start a timer", hint: "Count down and get an alert", run: () => navigate("/timer") },
    { label: "Open Alarms", hint: "Clock: ring at a time of day", run: () => navigate("/alarms") },
    { label: "New alarm", hint: "Set a time to ring", run: () => navigate("/alarms?add=alarm") },
    { label: "Open World clock", hint: "The time in other cities, and the best time to meet", run: () => navigate("/clock") },
    { label: "Open Notes", hint: "Notes and sticky notes", run: () => navigate("/notes") },
    { label: "New note", hint: "Write something down", run: () => navigate("/notes?add=note") },
    { label: "Open Record", hint: "Studio: record the screen or audio", run: () => navigate("/record") },
    { label: "Open VEditor", hint: "Studio: cut, silence and mark up a video", run: () => navigate("/veditor") },
    { label: "Open Transcripts", hint: "Studio: turn speech into text", run: () => navigate("/transcripts") },
    { label: "Humanize text", hint: "AI: make a text sound like a person wrote it", run: () => navigate("/humanize") },
    { label: "Simplify text", hint: "AI: easy English", run: () => navigate("/simplify") },
    { label: "New AI chat", hint: "AI: talk to Claude", run: () => navigate("/chat") },
    { label: "Open Windows", hint: "Tools: pin, opacity and capture hotkeys", run: () => navigate("/windows") },
    { label: "Open Colors", hint: "Tools: pick and convert colors", run: () => navigate("/colors") },
    { label: "Open QR code", hint: "Tools: make and read QR codes", run: () => navigate("/qr") },
    { label: "Scan QR code", hint: "Find a QR code on the screen", run: () => void window.tt?.qr?.scan() },
    { label: "Open Authenticator", hint: "Tools: one-time codes for signing in", run: () => navigate("/authenticator") },
    { label: "Open Internet", hint: "Tools: connection monitor, log and stats", run: () => navigate("/internet") },
    { label: "Open Settings", hint: "Configure the app", run: () => navigate("/settings") }
  ], [navigate, weeklyPlan]);
  const visible = query ? new Fuse(commands, { keys: ["label", "hint"], threshold: 0.35 }).search(query).map((r) => r.item) : commands;
  function run(command: Command) {
    command.run();
    onOpenChange(false);
    setQuery("");
  }
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-40 bg-black/40 backdrop-blur-[1px]" />
        <Dialog.Content aria-describedby={undefined} className="anim-drop fixed left-1/2 top-24 z-50 w-[560px] -translate-x-1/2 overflow-hidden rounded-[14px] border border-line bg-panel shadow-panel">
          <input className="w-full border-b border-line bg-transparent px-4 py-4 text-[15px] outline-none" placeholder="Type a command..." value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
          <div className="max-h-80 overflow-auto p-2">
            {visible.map((command) => (
              <button key={command.label} className="block w-full rounded-[10px] px-3 py-2 text-left hover:bg-surface" onClick={() => run(command)}>
                <div className="font-medium">{command.label}</div>
                <div className="text-[12px] text-muted">{command.hint}</div>
              </button>
            ))}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
