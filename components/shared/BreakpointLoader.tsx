interface BreakpointLoaderProps {
  size?: "sm" | "md" | "lg" | "xl";
  text?: string;
}

const loaderSizeMap = {
  sm: "bp-page-loader-sm",
  md: "bp-page-loader-md",
  lg: "bp-page-loader-lg",
  xl: "bp-page-loader-xl",
};

const textSizeMap = {
  sm: "text-xs",
  md: "text-sm",
  lg: "text-base",
  xl: "text-lg",
};

export function BreakpointLoader({ size = "md", text }: BreakpointLoaderProps) {
  return (
    <div
      role="status"
      aria-label={text || "Loading"}
      className="flex flex-col items-center justify-center gap-4"
    >
      <div className={`bp-page-loader flex-shrink-0 ${loaderSizeMap[size]}`} />
      {text && (
        <p className={`${textSizeMap[size]} font-black uppercase tracking-wide text-white`}>
          {text}
        </p>
      )}
    </div>
  );
}

export function BreakpointLoaderFullScreen({ text = "Loading..." }: { text?: string }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F0F12]/90 backdrop-blur-sm">
      <BreakpointLoader size="xl" text={text} />
    </div>
  );
}
