import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

export function AgentSetupLinks() {
  const gt = useGT();
  return (
    <nav aria-label={gt("Agent Setup sections")} className="flex gap-4 px-3 text-sm sm:px-4">
      <Link
        className="text-muted-foreground hover:text-foreground"
        to="/settings/personas"
        search={(search) => search}
        hash="personas"
      >
        <T>Personas</T>
      </Link>
      <Link
        className="text-muted-foreground hover:text-foreground"
        to="/settings/personas"
        search={(search) => search}
        hash="crews"
      >
        <T>Crews</T>
      </Link>
      <Link
        className="text-muted-foreground hover:text-foreground"
        to="/settings/personas"
        search={(search) => search}
        hash="playbooks"
      >
        <T>Playbooks</T>
      </Link>
    </nav>
  );
}
