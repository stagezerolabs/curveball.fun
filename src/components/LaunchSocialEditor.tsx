import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useStore } from "../app/useStore.js";
import { socialApi } from "../social/api";
import { useSocialAuth } from "../social/useSocialAuth";
import type { MarketSocialLinks } from "../markets/socialLinks";
import type { Token } from "../types";

const fields = [
  { key: "website", label: "Website" },
  { key: "xUrl", label: "X" },
  { key: "telegramUrl", label: "Telegram" },
  { key: "discordUrl", label: "Discord" },
] as const;

export function LaunchSocialEditor({ token }: { token: Token }) {
  const [links, setLinks] = useState<MarketSocialLinks>({
    website: token.website ?? "",
    xUrl: token.xUrl ?? "",
    telegramUrl: token.telegramUrl ?? "",
    discordUrl: token.discordUrl ?? "",
  });
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const queryClient = useQueryClient();
  const { ensureAuthenticated } = useSocialAuth();

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setNotice("");
    try {
      await ensureAuthenticated();
      const saved = await socialApi.updateMarketSocials(token.address, links);
      setLinks(saved);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["markets", "creator"] }),
        useStore.getState().loadToken(undefined, token.address, { force: true }),
      ]);
      setNotice("Links saved.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not save links.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="launch-social-editor" onSubmit={(event) => void save(event)}>
      <h3>Social links</h3>
      <p>Edit the links shown on this token’s market page.</p>
      <div className="launch-social-fields">
        {fields.map(({ key, label }) => (
          <label key={key}>
            <span>{label}</span>
            <input
              type="url"
              maxLength={500}
              placeholder="https://"
              value={links[key]}
              onChange={(event) =>
                setLinks((current) => ({ ...current, [key]: event.target.value }))
              }
            />
          </label>
        ))}
      </div>
      <div className="launch-social-actions">
        <button className="primary-button" type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save links"}
        </button>
        {notice && <span role="status">{notice}</span>}
      </div>
    </form>
  );
}
