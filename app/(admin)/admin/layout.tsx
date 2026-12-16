import type { Metadata } from "next";
import { resolveCurrentTenantAccount } from "@/lib/tenant/resolve";

export async function generateMetadata(): Promise<Metadata> {
  const tenant = await resolveCurrentTenantAccount();
  return {
    manifest: "/admin-manifest.json",
    appleWebApp: {
      capable: true,
      title: `${tenant.shortName} Admin`,
      statusBarStyle: "black-translucent",
    },
    icons: tenant.faviconUrl
      ? {
          icon: [{ url: tenant.faviconUrl }],
          apple: [{ url: tenant.faviconUrl }],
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
}

export default function AdminRouteLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
