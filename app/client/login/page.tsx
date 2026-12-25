import { redirect } from "next/navigation";

// Clients and staff share one sign-in page; old links and bookmarks keep working.
export default function ClientLoginPage() {
  redirect("/login");
}
