import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { dehydrate, hydrate, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useSSE } from "@/hooks/use-sse";
import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { ThemeProvider } from "next-themes";
import { AuthProvider } from "@/contexts/AuthContext";
import { LiveCallProvider } from "@/contexts/LiveCallContext";
import { CallProvider } from "@/contexts/CallContext";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Loader2 } from "lucide-react";
const Auth = lazy(() => import("./pages/Auth"));
const Index = lazy(() => import("./pages/Index"));
const Home = lazy(() => import("./pages/Home"));
const MyWork = lazy(() => import("./pages/MyWork"));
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
const Clients = lazy(() => import("./pages/Clients"));
const ClientDetail = lazy(() => import("./pages/ClientDetail"));
const Chat = lazy(() => import("./pages/Chat"));
const AIStudio = lazy(() => import("./pages/AIStudio"));
const Performance = lazy(() => import("./pages/Performance"));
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

const QUERY_CACHE_KEY = "mk_query_cache_v1";

try {
  const rawCache = localStorage.getItem(QUERY_CACHE_KEY);
  if (rawCache) hydrate(queryClient, JSON.parse(rawCache));
} catch {
  localStorage.removeItem(QUERY_CACHE_KEY);
}

let persistTimer: number | undefined;
queryClient.getQueryCache().subscribe(() => {
  window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    try {
      const state = dehydrate(queryClient, {
        shouldDehydrateQuery: (query) => query.state.status === "success",
      });
      localStorage.setItem(QUERY_CACHE_KEY, JSON.stringify(state));
    } catch {
      // A full browser cache should never block the app.
    }
  }, 250);
});

const RealtimeBridge = () => {
  useSSE();
  return null;
};

const AppLoading = () => (
  <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-background text-muted-foreground">
    <div className="flex items-center gap-2 text-foreground">
      <img src="/markom-logo.png" alt="MarKom" className="h-7 w-7" />
      <span className="text-sm font-medium">MarKom Workplace</span>
    </div>
    <div className="flex items-center gap-2 text-xs">
      <Loader2 className="h-4 w-4 animate-spin text-primary" />
      Loading your workspace...
    </div>
  </div>
);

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
                <ErrorBoundary>
                  <Suspense fallback={<AppLoading />}>
                  <Routes>
                  <Route path="/auth" element={<Auth />} />
                  <Route path="/" element={<Index />} />
                  <Route path="/meet/:room" element={<GuestJoin />} />
                  <Route path="/home" element={<ProtectedRoute permission="home"><Home /></ProtectedRoute>} />
                  <Route path="/work" element={<ProtectedRoute permission="tasks"><MyWork /></ProtectedRoute>} />
                  <Route path="/tasks" element={<Navigate to="/work?tab=tasks" replace />} />
                  <Route path="/projects" element={<ProtectedRoute permission="projects"><Projects /></ProtectedRoute>} />
                  <Route path="/projects/:id/report" element={<ProtectedRoute permission="projects"><ProjectReport /></ProtectedRoute>} />
                  <Route path="/projects/:id" element={<ProtectedRoute permission="projects"><ProjectDetail /></ProtectedRoute>} />
                  <Route path="/team" element={<ProtectedRoute permission="team"><Team /></ProtectedRoute>} />
                  <Route path="/performance" element={<ProtectedRoute permission="performance"><Performance /></ProtectedRoute>} />
                  <Route path="/attendance" element={<ProtectedRoute permission="attendance"><Attendance /></ProtectedRoute>} />
                  <Route path="/leaves" element={<ProtectedRoute permission="leaves"><Leaves /></ProtectedRoute>} />
                  <Route path="/logs" element={<Navigate to="/work?tab=worksheet" replace />} />
                  <Route path="/clients" element={<ProtectedRoute permission="clients"><Clients /></ProtectedRoute>} />
                  <Route path="/clients/:id" element={<ProtectedRoute permission="clients"><ClientDetail /></ProtectedRoute>} />
                  <Route path="/chat" element={<ProtectedRoute permission="chat"><Chat /></ProtectedRoute>} />
                  <Route path="/ai" element={<ProtectedRoute permission="ai_studio"><AIStudio /></ProtectedRoute>} />
                  <Route path="/files" element={<ProtectedRoute permission="files"><Files /></ProtectedRoute>} />
                  <Route path="/meetings" element={<ProtectedRoute permission="meetings"><Meetings /></ProtectedRoute>} />
                  <Route path="/calendar" element={<ProtectedRoute permission="calendar"><CalendarPage /></ProtectedRoute>} />
                  <Route path="/analytics" element={<Navigate to="/home" replace />} />
                  <Route path="/settings" element={<ProtectedRoute permission="settings"><Settings /></ProtectedRoute>} />
                  <Route path="*" element={<NotFound />} />
                  </Routes>
                  </Suspense>
                </ErrorBoundary>
              </CallProvider>
            </LiveCallProvider>
          </AuthProvider>
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  </ThemeProvider>
);

export default App;
