import { useState } from "react";
import { Navigate, Link } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, Eye, EyeOff } from "lucide-react";
import { MarkomLogo } from "@/components/MarkomLogo";
import { useToast } from "@/hooks/use-toast";
import { warmBackend } from "@/lib/api";
import { useEffect } from "react";

export default function Auth() {
  const { user, loading, signIn } = useAuth();
  const { toast } = useToast();
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    warmBackend();
  }, []);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (user) return <Navigate to="/" replace />;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      await signIn(loginEmail, loginPassword);
      toast({ title: "Welcome back!" });
    } catch (error: any) {
      const msg = error?.message || "";
      const isAuthError = msg.toLowerCase().includes("invalid credentials") || msg.includes("401") || msg.toLowerCase().includes("unauthorized");
      toast({
        title: isAuthError ? "Unauthorized account" : "Login failed",
        description: isAuthError ? "Unauthorized account or wrong username or password" : msg || "Unable to sign in",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="w-full max-w-[420px] border border-border rounded-md p-8 space-y-6">
        {/* Logo */}
        <div className="flex flex-col items-start gap-3">
          <Link to="/" className="flex items-center gap-2 hover:opacity-80 transition-opacity">
            <MarkomLogo size={20} />
            <span className="text-[14px] font-bold text-foreground tracking-[0.08em] uppercase">Markom Workplace</span>
          </Link>
          <p className="text-[13px] text-muted-foreground">Your MarKom internal workspace</p>
        </div>

        {/* Login only - account creation is admin-only */}
        <form onSubmit={handleLogin} className="space-y-3">
          <div className="space-y-1">
            <Label className="text-[12px]">Email</Label>
            <Input type="email" placeholder="you@example.com" value={loginEmail} onChange={(e) => setLoginEmail(e.target.value)} required className="h-8 text-[13px]" />
          </div>
          <div className="space-y-1">
            <Label className="text-[12px]">Password</Label>
            <div className="relative">
              <Input
                type={showPassword ? "text" : "password"}
                placeholder="••••••••"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                required
                className="h-8 pr-9 text-[13px]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                tabIndex={-1}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
          <Button type="submit" className="w-full h-8 text-[13px]" disabled={isSubmitting}>
            {isSubmitting && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            Sign In
          </Button>
        </form>
        <p className="text-[11px] text-muted-foreground text-center">Contact admin to create an account</p>

        <p className="text-left text-[11px] text-muted-foreground pt-2">
          © {new Date().getFullYear()} Markom Workplace
        </p>
      </div>
    </div>
  );
}
