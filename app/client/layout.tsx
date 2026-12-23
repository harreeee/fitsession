import ClientChrome from "@/components/client/ClientChrome";

export default function ClientLayout({ children }: { children: React.ReactNode }) {
  return <ClientChrome>{children}</ClientChrome>;
}
