import type { EnvironmentId } from "@t3tools/contracts";
import type { PersonScope } from "@t3tools/contracts/j5";
import { T, useGT } from "gt-react";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { useProjects } from "../../state/entities";

const SERVER = "server";

/**
 * What the People page's Share… shares: the whole server or one of its projects. Threads are
 * shared from the thread itself (People and access AC34).
 */
export function WhatPicker({
  environmentId,
  value,
  onChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly value: PersonScope | null;
  readonly onChange: (scope: PersonScope) => void;
}) {
  const gt = useGT();
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  const selected =
    value === null
      ? ""
      : value.kind === "project"
        ? value.projectId
        : value.kind === "server"
          ? SERVER
          : "";
  const picked = projects.find((project) => project.id === selected) ?? null;
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-medium text-foreground">
        <T context="label of the picker of what to share">What</T>
      </span>
      <Select
        value={selected}
        onValueChange={(next) =>
          onChange(
            next === SERVER
              ? { kind: "server" }
              : { kind: "project", projectId: projects.find((project) => project.id === next)!.id },
          )
        }
      >
        <SelectTrigger aria-label={gt("What to share")}>
          <SelectValue>
            {selected === SERVER
              ? gt("The whole server")
              : picked === null
                ? gt("Choose the server or a project")
                : picked.title}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          <SelectItem hideIndicator value={SERVER}>
            <T>The whole server</T>
          </SelectItem>
          {projects.map((project) => (
            <SelectItem hideIndicator key={project.id} value={project.id}>
              <span className="flex min-w-0 items-center gap-2">
                <ProjectFavicon project={project} />
                <span className="min-w-0 truncate">{project.title}</span>
              </span>
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </label>
  );
}
