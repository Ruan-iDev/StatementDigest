import { redirect } from "next/navigation";

/** Old Settings tile. Financial year and currency now live on Company details. */
export default function PreferencesPage() {
  redirect("/practice/configuration?panel=company");
}
