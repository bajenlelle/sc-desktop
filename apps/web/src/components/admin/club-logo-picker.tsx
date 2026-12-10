"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ImageUp, X } from "lucide-react";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SearchField } from "@/components/ui/search-field";
import { SpaceAvatar } from "@/components/space-avatar";
import { useTeamCatalog } from "@/lib/my-team";
import { cn } from "@/lib/utils";
import { clubCrestCandidates, searchClubCrests, type CrestCandidate, type PickedTeam } from "@scoutable/shared/lib/club-crest";
import { orgLogoFileProblem, ORG_LOGO_TYPES, setOrgLogo, uploadOrgLogo } from "@scoutable/shared/lib/org-logo";
import { createClient } from "@/lib/supabase/client";

/** A club's logo as chosen: a crest url (league CDN or storage), a file still to upload, or none. */
export type LogoChoice = { kind: "url"; url: string } | { kind: "file"; file: File; preview: string } | null;

export function logoChoicePreview(choice: LogoChoice): string | null {
  return choice?.kind === "url" ? choice.url : choice?.kind === "file" ? choice.preview : null;
}

/** "Superettan Herr · Basketettan Dam", or why it is offered. */
function candidateMeta(c: CrestCandidate): string {
  const leagues = c.leagues.join(" · ");
  if (c.source === "members") return `${c.picks === 1 ? "1 member picked it" : `${c.picks} members picked it`}${leagues ? ` · ${leagues}` : ""}`;
  return leagues;
}

/** Blob URLs for picked files, revoked when the picker goes away. */
function useFilePreview(): (file: File) => string {
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);
  return (file) => {
    const u = URL.createObjectURL(file);
    urls.current.push(u);
    return u;
  };
}

/** Saves a choice as the club's logo: uploads a file first. Returns the saved URL. */
export async function saveLogoChoice(orgId: string, choice: LogoChoice): Promise<string | null> {
  const supabase = createClient();
  const url = choice?.kind === "file" ? await uploadOrgLogo(supabase, orgId, choice.file) : choice?.kind === "url" ? choice.url : null;
  await setOrgLogo(supabase, orgId, url);
  return url;
}

/**
 * The logo row's control: the club's badge as it will look, and a popover to
 * choose it. Empty search: the crests suggested for the club's name (and its
 * members' teams); typing searches every league club. An uploaded image is a
 * file until the caller saves it. Platform admins only.
 */
export function ClubLogoPicker({
  name,
  value,
  onChange,
  picked,
  disabled,
  align = "end",
  bare = false,
}: {
  name: string;
  value: LogoChoice;
  onChange: (choice: LogoChoice) => void;
  /** Teams the club's members picked as "Your team", for suggestions. */
  picked?: PickedTeam[];
  disabled?: boolean;
  align?: "start" | "end";
  /** Just the button, where the row already shows the badge. */
  bare?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const { teams: catalog } = useTeamCatalog();
  const fileInput = useRef<HTMLInputElement>(null);
  const preview = useFilePreview();
  const current = logoChoicePreview(value);

  const suggested = useMemo(() => clubCrestCandidates(name, { picked, catalog }).candidates, [name, picked, catalog]);
  const results = useMemo(() => (query.trim() ? searchClubCrests(query, catalog) : suggested), [query, catalog, suggested]);

  function choose(choice: LogoChoice) {
    onChange(choice);
    setOpen(false);
    setQuery("");
  }

  function onFile(file: File | undefined) {
    if (!file) return;
    const problem = orgLogoFileProblem(file);
    if (problem) {
      toast.error(problem);
      return;
    }
    choose({ kind: "file", file, preview: preview(file) });
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={current ? "Change logo" : "Choose logo"}
          className={cn(
            "flex items-center text-sm text-foreground outline-none transition-[background-color,transform] duration-100 focus-visible:ring-2 focus-visible:ring-selection disabled:opacity-50",
            bare
              ? "h-8 rounded-md bg-fill-2 px-3 font-medium hover:bg-fill-3 active:bg-fill-4 pointer-coarse:h-10 pointer-coarse:px-4"
              : "-my-1 gap-2.5 rounded-md py-1 pr-1.5 pl-1 hover:bg-fill-1 active:scale-[0.98] active:bg-fill-2 data-[state=open]:bg-fill-2",
          )}
        >
          {!bare && <SpaceAvatar name={name.trim() || "?"} personal={false} logoUrl={current} className="size-9 rounded-lg text-xs" />}
          <span>{current ? "Change…" : "Choose…"}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align={align} className="flex max-h-[min(28rem,var(--radix-popover-content-available-height))] w-80 flex-col p-0">
        <div className="p-2">
          <SearchField
            autoFocus
            placeholder="Search league clubs"
            aria-label="Search league clubs"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-1" role="listbox" aria-label="Club logos">
          {!query.trim() && results.length > 0 && (
            <p className="px-2 pt-1 pb-0.5 text-caption font-semibold text-muted-foreground">Suggested</p>
          )}
          {results.map((c) => {
            const selected = current === c.url;
            return (
              <button
                key={c.key}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => choose({ kind: "url", url: c.url })}
                className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left outline-none transition-colors duration-100 hover:bg-fill-1 focus-visible:bg-fill-1 active:bg-fill-2"
              >
                <SpaceAvatar
                  name={c.label}
                  personal={false}
                  logoUrl={c.url}
                  className={cn("size-8 rounded-lg", selected && "ring-2 ring-foreground ring-inset")}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-foreground">{c.label}</span>
                  {candidateMeta(c) && <span className="block truncate text-callout text-muted-foreground">{candidateMeta(c)}</span>}
                </span>
                {selected && <Check className="size-4 shrink-0 text-foreground" aria-hidden />}
              </button>
            );
          })}
          {query.trim() && results.length === 0 && (
            <p className="px-2 py-3 text-sm text-muted-foreground">{catalog ? "No league club matches." : "Loading clubs…"}</p>
          )}
          {!query.trim() && results.length === 0 && (
            <p className="px-2 py-3 text-sm text-muted-foreground">No suggestion for this name. Search the league clubs.</p>
          )}
        </div>
        <div className="flex border-t border-separator p-1">
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            className="flex flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm text-foreground outline-none hover:bg-fill-1 focus-visible:bg-fill-1 active:bg-fill-2"
          >
            <ImageUp className="size-4 text-muted-foreground" aria-hidden />
            Upload image…
          </button>
          {current && (
            <button
              type="button"
              onClick={() => choose(null)}
              className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-foreground outline-none hover:bg-fill-1 focus-visible:bg-fill-1 active:bg-fill-2"
            >
              <X className="size-4 text-muted-foreground" aria-hidden />
              Remove
            </button>
          )}
          <input
            ref={fileInput}
            type="file"
            accept={ORG_LOGO_TYPES.join(",")}
            className="hidden"
            onChange={(e) => {
              onFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}
