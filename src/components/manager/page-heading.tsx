import type { LucideIcon } from "lucide-react";

export function PageHeading({ title, description, icon: Icon }: {
  title: string; description: string; icon: LucideIcon;
}) {
  return (
    <div className="page-heading">
      <h1><Icon aria-hidden="true" /> {title}</h1>
      <p>{description}</p>
    </div>
  );
}
