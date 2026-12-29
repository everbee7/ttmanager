import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createHashRouter, Navigate, RouterProvider } from "react-router-dom";
import { AppShell } from "./shell/AppShell";
import { TodayPage } from "./pages/TodayPage";
import { TimelinePage } from "./pages/TimelinePage";
import { TasksPage } from "./pages/TasksPage";
import { SimplePage } from "./pages/SimplePage";
import { SettingsPage } from "./pages/SettingsPage";
import { RemindersPage } from "./pages/RemindersPage";
import { WorklogPage } from "./pages/WorklogPage";
import { TimerPage } from "./pages/TimerPage";
import { AlarmsPage } from "./pages/AlarmsPage";
import { AlarmRingPage } from "./pages/AlarmRingPage";
import { WorldClockPage } from "./pages/WorldClockPage";
import { WindowsPage } from "./pages/WindowsPage";
import { CalendarPage } from "./pages/CalendarPage";
import { ColorsPage } from "./pages/ColorsPage";
import { QrPage } from "./pages/QrPage";
import { AuthenticatorPage } from "./pages/AuthenticatorPage";
import { InternetPage } from "./pages/InternetPage";
import { RewritePage } from "./pages/RewritePage";
import { ChatPage } from "./pages/ChatPage";
import { OverlayPage } from "./pages/OverlayPage";
import { StickerPage } from "./pages/StickerPage";
import { ClipsPage } from "./pages/ClipsPage";
import { PlanPage } from "./pages/PlanPage";
import { RecordPage } from "./pages/RecordPage";
import { RecorderBarPage } from "./pages/RecorderBarPage";
import { TranscriptsPage } from "./pages/TranscriptsPage";
import { VEditorPage } from "./pages/VEditorPage";
import { ListenerPage } from "./pages/ListenerPage";
import { CaptionsPage } from "./pages/CaptionsPage";
import { NotesPage } from "./pages/NotesPage";
import { StickyNotePage } from "./pages/StickyNotePage";
import { NoteMenuPage } from "./pages/NoteMenuPage";
import "./styles.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => {
        const message = error instanceof Error ? error.message : "";
        if (message.includes("Local service error")) return failureCount < 40;
        return failureCount < 8;
      },
      retryDelay: (attempt) => Math.min(1000 * Math.max(1, attempt), 5000),
      refetchOnMount: "always",
      refetchOnReconnect: "always",
      refetchOnWindowFocus: true
    }
  }
});
const router = createHashRouter([
  {
    path: "/",
    element: <AppShell />,
    children: [
      { index: true, element: <TodayPage /> },
      { path: "plan", element: <PlanPage /> },
      { path: "timeline", element: <TimelinePage /> },
      { path: "tasks", element: <TasksPage /> },
      { path: "calendar", element: <CalendarPage /> },
      { path: "reminders", element: <RemindersPage /> },
      { path: "worklog", element: <WorklogPage /> },
      { path: "timer", element: <TimerPage /> },
      { path: "alarms", element: <AlarmsPage /> },
      { path: "clock", element: <WorldClockPage /> },
      { path: "windows", element: <WindowsPage /> },
      { path: "notes", element: <NotesPage /> },
      { path: "record", element: <RecordPage /> },
      { path: "veditor", element: <VEditorPage /> },
      { path: "transcripts", element: <TranscriptsPage /> },
      { path: "colors", element: <ColorsPage /> },
      { path: "qr", element: <QrPage /> },
      { path: "authenticator", element: <AuthenticatorPage /> },
      { path: "internet", element: <InternetPage /> },
      { path: "humanize", element: <RewritePage key="humanize" tool="humanize" /> },
      { path: "simplify", element: <RewritePage key="simplify" tool="simplify" /> },
      { path: "chat", element: <ChatPage /> },
      { path: "history", element: <Navigate to="/" replace /> },
      { path: "reports", element: <Navigate to="/" replace /> },
      { path: "settings", element: <SettingsPage /> }
    ]
  },
  // Pages for the app's small tool windows; they have no shell around them.
  { path: "/overlay", element: <OverlayPage /> },
  { path: "/sticker", element: <StickerPage /> },
  { path: "/clips", element: <ClipsPage /> },
  { path: "/alarm", element: <AlarmRingPage /> },
  { path: "/note", element: <StickyNotePage /> },
  { path: "/note-menu", element: <NoteMenuPage /> },
  { path: "/recbar", element: <RecorderBarPage /> },
  { path: "/listener", element: <ListenerPage /> },
  { path: "/captions", element: <CaptionsPage /> }
]);

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </React.StrictMode>
);
