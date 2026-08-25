import React, { useState } from "react";
import { 
  useTracks, 
  useParticipants, 
  useLocalParticipant, 
  Track, 
  TrackReference 
} from "@livekit/components-react";
import { 
  Mic, MicOff, Video, VideoOff, ScreenShare, 
  PhoneOff, Settings, Users, MessageSquare, 
  Maximize, Minimize, UserPlus 
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Card } from "@/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Separator } from "@/components/ui/separator";
import { VideoTrack } from "@livekit/components-react";

export default function MeetingRoom({ onLeave }: { onLeave: () => void }) {
  const participants = useParticipants();
  const localParticipant = useLocalParticipant();
  const tracks = useTracks([Track.Source.Camera, Track.Source.Screen]);
  const [showParticipants, setShowParticipants] = useState(false);

  const toggleMic = async () => {
    await localParticipant?.setMicrophoneEnabled(!localParticipant?.isMicrophoneEnabled);
  };

  const toggleCamera = async () => {
    await localParticipant?.setCameraEnabled(!localParticipant?.isCameraEnabled);
  };

  const toggleScreenShare = async () => {
    await localParticipant?.setScreenShareEnabled(!localParticipant?.isScreenShareEnabled);
  };

  return (
    <div className="flex h-full w-full bg-background text-foreground overflow-hidden">
      {/* Main Video Area */}
      <div className="flex-1 relative flex flex-col bg-muted/30">
        <div className="flex-1 p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 auto-rows-fr overflow-y-auto">
          {tracks.map((track) => (
            <Card key={track.participant.identity} className="relative aspect-video bg-black rounded-xl overflow-hidden border-none group">
              <VideoTrack track={track} className="h-full w-full object-cover" />
              <div className="absolute bottom-2 left-2 flex items-center gap-2 bg-black/40 backdrop-blur-md px-2 py-1 rounded-md text-white">
                <span className="text-[11px] font-medium truncate max-w-[100px]">
                  {track.participant.identity}
                </span>
                {track.source === Track.Source.Screen && (
                  <span className="text-[9px] bg-primary px-1 rounded uppercase">Screen</span>
                )}
              </div>
              <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity">
                <Button size="icon" variant="secondary" className="h-7 w-7 rounded-full bg-black/40 text-white hover:bg-black/60">
                  <Settings className="h-3 w-3" />
                </Button>
              </div>
            </Card>
          ))}
          {tracks.length === 0 && (
            <div className="col-span-full flex flex-col items-center justify-center text-muted-foreground space-y-2">
              <Video className="h-12 w-12 opacity-20" />
              <p className="text-sm">Waiting for participants to share video...</p>
            </div>
          )}
        </div>

        {/* Bottom Control Bar */}
        <div className="h-20 border-t border-border bg-background/80 backdrop-blur-md flex items-center justify-between px-6">
          <div className="flex items-center gap-4">
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button 
                    variant={localParticipant?.isMicrophoneEnabled ? "secondary" : "destructive"} 
                    size="icon" 
                    className="h-10 w-10 rounded-full" 
                    onClick={toggleMic}
                  >
                    {localParticipant?.isMicrophoneEnabled ? <Mic className="h-5 w-5" /> : <MicOff className="h-5 w-5" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Microphone</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button 
                    variant={localParticipant?.isCameraEnabled ? "secondary" : "destructive"} 
                    size="icon" 
                    className="h-10 w-10 rounded-full" 
                    onClick={toggleCamera}
                  >
                    {localParticipant?.isCameraEnabled ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Camera</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button 
                    variant={localParticipant?.isScreenShareEnabled ? "secondary" : "outline"} 
                    size="icon" 
                    className="h-10 w-10 rounded-full" 
                    onClick={toggleScreenShare}
                  >
                    <ScreenShare className="h-5 w-5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Share Screen</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>

          <Button 
            variant="destructive" 
            size="sm" 
            className="h-10 px-6 rounded-full font-medium gap-2" 
            onClick={onLeave}
          >
            <PhoneOff className="h-4 w-4" /> Leave Call
          </Button>

          <div className="flex items-center gap-2">
            <Button 
              variant="ghost" 
              size="icon" 
              className="h-10 w-10 rounded-full" 
              onClick={() => setShowParticipants(!showParticipants)}
            >
              <Users className="h-5 w-5" />
            </Button>
            <Button variant="ghost" size="icon" className="h-10 w-10 rounded-full">
              <MessageSquare className="h-5 w-5" />
            </Button>
          </div>
        </div>
      </div>

      {/* Right Sidebar: Participants */}
      {showParticipants && (
        <aside className="w-72 border-l border-border bg-card flex flex-col animate-in slide-in-from-right duration-300">
          <div className="p-4 border-b border-border flex items-center justify-between">
            <span className="text-sm font-medium">Participants ({participants.length})</span>
            <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px] gap-1" onClick={() => {}}>
              <UserPlus className="h-3 w-3" /> Invite
            </Button>
          </div>
          <ScrollArea className="flex-1 p-2">
            <div className="space-y-1">
              {participants.map((p) => (
                <div key={p.identity} className="flex items-center justify-between p-2 rounded-md hover:bg-muted transition-colors">
                  <div className="flex items-center gap-2 overflow-hidden">
                    <Avatar className="h-7 w-7">
                      <AvatarFallback className="text-[10px] bg-muted text-muted-foreground">
                        {p.identity.slice(0, 2).toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <span className="text-xs truncate">{p.name || p.identity}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    {p.isMicrophoneEnabled ? <Mic className="h-3 w-3 text-success" /> : <MicOff className="h-3 w-3 text-muted-foreground" />}
                    {p.isCameraEnabled ? <Video className="h-3 w-3 text-success" /> : <VideoOff className="h-3 w-3 text-muted-foreground" />}
                  </div>
                </div>
              ))}
            </div>
          </ScrollArea>
        </aside>
      )}
    </div>
  );
}
