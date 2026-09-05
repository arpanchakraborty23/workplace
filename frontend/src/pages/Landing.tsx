import { Link } from "react-router-dom";
import { ArrowRight, Moon, Sun } from "lucide-react";
import { MarkomLogo } from "@/components/MarkomLogo";
import { useTheme } from "next-themes";
import { useEffect } from "react";
import { warmBackend } from "@/lib/api";

const SLATE_HSL = "215 16% 47%";
const SLATE_DARK = "215 14% 55%";

const Landing = () => {
  const { theme, setTheme } = useTheme();

  useEffect(() => {
    warmBackend();
    const root = document.documentElement;
    const hsl = theme === "dark" ? SLATE_DARK : SLATE_HSL;
    root.style.setProperty("--primary", hsl);
    root.style.setProperty("--ring", hsl);
    root.style.setProperty("--sidebar-primary", hsl);
    root.style.setProperty("--sidebar-ring", hsl);
  }, [theme]);

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      {/* Nav */}
      <nav className="fixed top-0 z-50 w-full bg-background/80 backdrop-blur border-b border-border px-6">
        <div className="mx-auto flex h-[56px] max-w-[1200px] items-center justify-between">
          <Link to="/" className="flex items-center gap-2.5">
            <MarkomLogo size={28} />
            <span className="text-[14px] font-bold tracking-[0.08em] uppercase">Workplace</span>
          </Link>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              className="h-8 w-8 flex items-center justify-center text-foreground/70 hover:text-foreground transition-colors"
              title="Toggle theme"
            >
              <Sun className="h-4 w-4 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
              <Moon className="absolute h-4 w-4 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
            </button>
            <Link to="/auth">
              <button className="text-[13px] h-8 px-4 border border-foreground/30 hover:bg-foreground hover:text-background transition-colors">
                Log in
              </button>
            </Link>
          </div>
        </div>
      </nav>

      {/* Hero — brief, centered */}
      <main className="flex-1 flex flex-col items-center justify-center px-6 pt-28 pb-16">
        <div className="flex flex-col items-center text-center max-w-[560px] w-full">
          <MarkomLogo size={80} />
          <h1 className="mt-6 text-[clamp(2rem,5vw,2.75rem)] font-semibold tracking-[-0.03em] leading-[1.05]">
            MarKom Workplace
          </h1>
          <p className="mt-3 text-[13px] uppercase tracking-[0.14em] text-muted-foreground">
            Internal workspace
          </p>
          <p className="mt-4 text-[15px] leading-relaxed text-muted-foreground max-w-[420px]">
            Tasks, projects and people — in one private workspace for the MarKom team.
          </p>

          <Link to="/auth" className="mt-8" onClick={warmBackend}>
            <button className="group inline-flex items-center gap-2 bg-foreground text-background px-7 py-3 text-[14px] font-medium hover:bg-foreground/90 transition-colors">
              Enter workplace
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
            </button>
          </Link>

          <p className="mt-3 text-[11px] text-muted-foreground">Internal use only · markom.co.in</p>
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-border">
        <div className="mx-auto max-w-[1200px] px-6 py-5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <MarkomLogo size={20} />
            <span className="text-[11px] font-bold uppercase tracking-[0.08em]">MarKom Workplace</span>
          </div>
          <span className="text-[11px] text-muted-foreground">© {new Date().getFullYear()} MarKom</span>
        </div>
      </footer>
    </div>
  );
};

export default Landing;
