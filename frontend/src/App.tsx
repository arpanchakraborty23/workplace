import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useSSE } from "@/hooks/use-sse";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { ThemeProvider } from "next-themes";
import { AuthProvider } from "@/contexts/AuthContext";
import { LiveCallProvider } from "@/contexts/LiveCallContext";
import { CallProvider } from "@/contexts/CallContext";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import Auth from "./pages/Auth";
import Index from "./pages/Index";
import Home from "./pages/Home";
import Tasks from "./pages/Tasks";
import Projects from "./pages/Projects";
import ProjectDetail from "./pages/ProjectDetail";
import ProjectReport from "./pages/ProjectReport";
import Team from "./pages/Team";
import Attendance from "./pages/Attendance";
import Leaves from "./pages/Leaves";
import Files from "./pages/Files";
import Meetings from "./pages/Meetings";
import GuestJoin from "./pages/GuestJoin";
import CalendarPage from "./pages/Calendar";
import DailyLogs from "./pages/DailyLogs";
import Analytics from "./pages/Analytics";
import Clients from "./pages/Clients";
import ClientDetail from "./pages/ClientDetail";
import Chat from "./pages/Chat";
import Settings from "./pages/Settings";
import NotFound from "./pages/NotFound";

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
              </CallProvider>
            </LiveCallProvider>
          </AuthProvider>
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  </ThemeProvider>
);

export default App;
