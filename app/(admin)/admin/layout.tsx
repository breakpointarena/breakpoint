import type { Metadata } from "next";
import { BRAND } from "@/lib/brand";

export const metadata: Metadata = {
  manifest: "/admin-manifest.json",
  appleWebApp: {
    capable: true,
    title: `${BRAND.shortName} Admin`,
    statusBarStyle: "black-translucent",
  },
  icons: BRAND.faviconUrl
    ? {
        icon: [{ url: BRAND.faviconUrl }],
        apple: [{ url: BRAND.faviconUrl }],
      }
    : {
        icon: [
          { url: "/admin-icon-192.png", sizes: "192x192", type: "image/png" },
          { url: "/admin-icon-512.png", sizes: "512x512", type: "image/png" },
        ],
        apple: [
          { url: "/admin-icon-180.png", sizes: "180x180", type: "image/png" },
        ],
      },
};

export default function AdminRouteLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
