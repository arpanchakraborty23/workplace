import React, { createContext, useContext, useEffect, useState, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Phone, PhoneOff, PhoneIncoming } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "./AuthContext";
import { useLiveCall } from "./LiveCallContext";
import { supabase } from "@/integrations/supabase/client";

interface CallState {
  incomingCall: any | null;
  answerCall: (call: any) => Promise<void>;
  declineCall: (call: any) => Promise<void>;
}

const CallContext = createContext<CallState | undefined>(undefined);

export function CallProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const { startCall } = useLiveCall();
  const [incomingCall, setIncomingCall] = useState<any | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const oscillatorRef = useRef<OscillatorNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const startRingtone = () => {
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = 880;
      osc.connect(gain);
      gain.connect(ctx.destination);
      gain.gain.value = 0.1;
      osc.start();
      oscillatorRef.current = osc;
      audioCtxRef.current = ctx;
      setTimeout(() => stopRingtone(), 30000);
    } catch (e) {
      console.error("Ringtone error:", e);
    }
  };

  const stopRingtone = () => {
    try {
      oscillatorRef.current?.stop();
      audioCtxRef.current?.close();
      oscillatorRef.current = null;
      audioCtxRef.current = null;
    } catch (e) {}
  };

  useEffect(() => {
    if (!user) return;

    const poll = async () => {
      try {
        const { data } = await supabase
          .from("notifications")
          .select("*")
          .eq("user_id", user.id)
          .eq("kind", "call")
          .eq("is_read", false)
          .order("created_at", { ascending: false })
          .limit(1);

        const callNotif = data && data[0];
        if (callNotif && !incomingCall) {
          const room = new URLSearchParams(new URL(callNotif.link, window.location.origin).search).get("room") || callNotif.link;
          setIncomingCall({ ...callNotif, room });
          startRingtone();
          // Auto-expire the ringing overlay after 30s — otherwise an unanswered
          // call leaves a full-screen invisible blocker over the whole app.
          setTimeout(() => {
            setIncomingCall((cur: any) => {
              if (cur && cur.id === callNotif.id) {
                void supabase.from("notifications").update({ is_read: true }).eq("id", callNotif.id);
                return null;
              }
              return cur;
            });
          }, 30000);
        }
      } catch (err) {
        console.error("Call polling error:", err);
      }
    };

    poll();
    const iv = setInterval(poll, 3000); // snappy ring pickup
    return () => {
      clearInterval(iv);
      stopRingtone();
    };
  }, [user, incomingCall]);

  const answerCall = async (call: any) => {
    stopRingtone();
    try {
      await supabase.from("notifications").update({ is_read: true }).eq("id", call.id);
      setIncomingCall(null);
      // Join the room instantly from wherever the user currently is
      await startCall(call.room);
    } catch (e) {
      toast.error("Failed to answer call");
    }
  };

  const declineCall = async (call: any) => {
    stopRingtone();
    try {
      await supabase.from("notifications").update({ is_read: true }).eq("id", call.id);
      setIncomingCall(null);
      toast("Call declined");
    } catch (e) {
      toast.error("Failed to decline call");
    }
  };

  return (
    <CallContext.Provider value={{ incomingCall, answerCall, declineCall }}>
      {children}
      {incomingCall && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="bg-card border rounded-xl p-6 w-80 text-center shadow-xl animate-in fade-in zoom-in duration-300">
            <div className="h-16 w-16 rounded-full bg-primary/15 flex items-center justify-center mx-auto mb-3">
              <PhoneIncoming className="h-8 w-8 text-primary animate-pulse" />
            </div>
            <p className="text-[13px] font-medium">{incomingCall.title}</p>
            <p className="text-[11px] text-muted-foreground mt-1">{incomingCall.body}</p>
            <p className="text-[10px] text-muted-foreground mt-1">Incoming call — ringing...</p>
            <div className="flex gap-2 mt-4">
              <Button size="sm" variant="outline" className="flex-1 h-8 gap-1" onClick={() => declineCall(incomingCall)}>
                <PhoneOff className="h-3.5 w-3.5" /> Decline
              </Button>
              <Button size="sm" className="flex-1 h-8 gap-1 bg-success hover:bg-success/90" onClick={() => answerCall(incomingCall)}>
                <Phone className="h-3.5 w-3.5" /> Answer
              </Button>
            </div>
          </div>
        </div>
      )}
    </CallContext.Provider>
  );
}

export function useCall() {
  const context = useContext(CallContext);
  if (!context) throw new Error("useCall must be used within CallProvider");
  return context;
}
