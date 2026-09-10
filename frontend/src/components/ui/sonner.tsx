import { useTheme } from "next-themes";
import { Toaster as Sonner, toast } from "sonner";

type ToasterProps = React.ComponentProps<typeof Sonner>;

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme();

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      position="bottom-right"
      visibleToasts={4}
      gap={10}
      offset={{ bottom: 16, right: 16 }}
      duration={4200}
      closeButton
      className="toaster group"
      toastOptions={{
        classNames: {
          toast:
            "group toast group-[.toaster]:bg-background group-[.toaster]:text-foreground group-[.toaster]:border-border group-[.toaster]:shadow-xl group-[.toaster]:rounded-xl group-[.toaster]:p-3 group-[.toaster]:gap-2.5",
          title: "group-[.toast]:text-[13px] group-[.toast]:font-semibold group-[.toast]:leading-snug group-[.toast]:tracking-tight",
          description: "group-[.toast]:text-[12px] group-[.toast]:text-muted-foreground group-[.toast]:leading-snug",
          icon: "group-[.toast]:mt-0.5 group-[.toast]:h-4 group-[.toast]:w-4 group-[.toast]:shrink-0",
          content: "group-[.toast]:gap-0.5",
          actionButton:
            "group-[.toast]:bg-primary group-[.toast]:text-primary-foreground group-[.toast]:text-[12px] group-[.toast]:font-medium group-[.toast]:rounded-lg group-[.toast]:px-2.5 group-[.toast]:h-7",
          cancelButton:
            "group-[.toast]:bg-muted group-[.toast]:text-muted-foreground group-[.toast]:text-[12px] group-[.toast]:rounded-lg group-[.toast]:px-2.5 group-[.toast]:h-7",
          closeButton:
            "group-[.toast]:bg-background group-[.toast]:text-muted-foreground group-[.toast]:border-border group-[.toast]:rounded-md group-[.toast]:hover:text-foreground",
        },
      }}
      {...props}
    />
  );
};

export { Toaster, toast };
