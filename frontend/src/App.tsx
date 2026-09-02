import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useSSE } from "@/hooks/use-sse";
import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { ThemeProvider } from "next-themes";
import { AuthProvider } from "@/contexts/AuthContext";
import { LiveCallProvider } from "@/contexts/LiveCallContext";
import { CallProvider } from "@/contexts/CallContext";
import { ProtectedRoute } from "@/components/ProtectedRoute";
const Auth = lazy(() => import("./pages/Auth"));
const Index = lazy(() => import("./pages/Index"));
const Home = lazy(() => import("./pages/Home"));
const Tasks = lazy(() => import("./pages/Tasks"));
const Projects = lazy(() => import("./pages/Projects"));
const ProjectDetail = lazy(() => import("./pages/ProjectDetail"));
const ProjectReport = lazy(() => import("./pages/ProjectReport"));
const Team = lazy(() => import("./pages/Team"));
const Attendance = lazy(() => import("./pages/Attendance"));
const Leaves = lazy(() => import("./pages/Leaves"));
const Files = lazy(() => import("./pages/Files"));
const Meetings = lazy(() => import("./pages/Meetings"));
const GuestJoin = lazy(() => import("./pages/GuestJoin"));
const CalendarPage = lazy(() => import("./pages/Calendar"));
const DailyLogs = lazy(() => import("./pages/DailyLogs"));
const Analytics = lazy(() => import("./pages/Analytics"));
const Clients = lazy(() => import("./pages/Clients"));
const ClientDetail = lazy(() => import("./pages/ClientDetail"));
const Chat = lazy(() => import("./pages/Chat"));
const Settings = lazy(() => import("./pages/Settings"));
const NotFound = lazy(() => import("./pages/NotFound"));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      gcTime: 10 * 60 * 1000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

const RealtimeBridge = () => {
  useSSE();
  return null;
};

const App = () => (
  <ThemeProvider attribute="class" defaultTheme="dark" enableSystem>
    <QueryClientProvider client={queryClient}>
      <RealtimeBridge />
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <AuthProvider>
            <LiveCallProvider>
              <CallProvider>
                <Suspense fallback={<div className="min-h-screen bg-background" />}>
                <Routes>
                <Route path="/auth" element={<Auth />} />
                <Route path="/" element={<Index />} />
                <Route path="/meet/:room" element={<GuestJoin />} />
                <Route path="/home" element={<ProtectedRoute permission="home"><Home /></ProtectedRoute>} />
                <Route path="/tasks" element={<ProtectedRoute permission="tasks"><Tasks /></ProtectedRoute>} />
                <Route path="/projects" element={<ProtectedRoute permission="projects"><Projects /></ProtectedRoute>} />
                <Route path="/projects/:id/report" element={<ProtectedRoute permission="projects"><ProjectReport /></ProtectedRoute>} />
                <Route path="/projects/:id" element={<ProtectedRoute permission="projects"><ProjectDetail /></ProtectedRoute>} />
                <Route path="/team" element={<ProtectedRoute permission="team"><Team /></ProtectedRoute>} />
                <Route path="/attendance" element={<ProtectedRoute permission="attendance"><Attendance /></ProtectedRoute>} />
                <Route path="/leaves" element={<ProtectedRoute permission="leaves"><Leaves /></ProtectedRoute>} />
                <Route path="/logs" element={<ProtectedRoute permission="worksheet"><DailyLogs /></ProtectedRoute>} />
                <Route path="/clients" element={<ProtectedRoute permission="clients"><Clients /></ProtectedRoute>} />
                <Route path="/clients/:id" element={<ProtectedRoute permission="clients"><ClientDetail /></ProtectedRoute>} />
                <Route path="/chat" element={<ProtectedRoute permission="chat"><Chat /></ProtectedRoute>} />
                <Route path="/files" element={<ProtectedRoute permission="files"><Files /></ProtectedRoute>} />
                <Route path="/meetings" element={<ProtectedRoute permission="meetings"><Meetings /></ProtectedRoute>} />
                <Route path="/calendar" element={<ProtectedRoute permission="calendar"><CalendarPage /></ProtectedRoute>} />
                <Route path="/analytics" element={<ProtectedRoute permission="analytics"><Analytics /></ProtectedRoute>} />
                <Route path="/settings" element={<ProtectedRoute permission="settings"><Settings /></ProtectedRoute>} />
                <Route path="*" element={<NotFound />} />
                </Routes>
                </Suspense>
              </CallProvider>
            </LiveCallProvider>
          </AuthProvider>
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  </ThemeProvider>
);

export default App;
