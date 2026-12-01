import { useState } from "react";
import { clearSchoolLink, getSchoolLink } from "../data/api";
import { syncSchool } from "../lib/schoolSync";
import { useAsync, useDataVersion } from "../lib/useAsync";
import { timeAgo } from "../lib/notifications";
import { Button, SectionHead, Skeleton, Tile } from "../ui/primitives";
import { useToast } from "../ui/Toast";
import { EcoleDirecteImport, importMessage } from "./EcoleDirecteImport";

/** Settings: the saved École Directe connection (status, update now, reconnect, disconnect). */
export function SchoolLinkPanel() {
  const link = useAsync(getSchoolLink);
  const { bump } = useDataVersion();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const l = link.data;

  const update = async () => {
    setBusy(true);
    const r = await syncSchool(true);
    setBusy(false);
    bump();
    if (r.status === "ok") toast(importMessage(r.summary));
    else if (r.status === "reconnect" || r.status === "error") toast(r.message, "negative");
  };

  return (
    <Tile labelledBy="set-ed" id="ecoledirecte">
      <SectionHead id="set-ed" title="École Directe" />
      {link.status === "loading" ? (
        <Skeleton h="3rem" />
      ) : !l ? (
        <>
          <p className="muted" style={{ fontSize: "var(--fs-sm)", marginTop: 0 }}>
            Connectez votre compte École Directe : notes, devoirs et emploi du temps se mettront à jour tout seuls à chaque ouverture de Litrium.
          </p>
          <div>
            <Button type="button" variant="ink" icon="link" onClick={() => setConnecting(true)}>
              Connecter École Directe
            </Button>
          </div>
        </>
      ) : (
        <>
          {l.status === "reconnect" ? (
            <p className="notice notice--warn">{l.message ?? "École Directe demande de vous reconnecter."}</p>
          ) : (
            <p className="notice">
              ✓ Connecté{l.label ? ` (${l.label})` : ""} · mise à jour automatique à chaque ouverture
              {l.lastSync ? ` · dernière ${timeAgo(l.lastSync)}` : ""}
            </p>
          )}
          <p className="muted" style={{ fontSize: "var(--fs-sm)" }}>
            Litrium garde seulement un jeton de connexion chiffré, jamais votre mot de passe. Changer votre mot de passe École Directe le rend inutilisable.
          </p>
          <div className="row-gap">
            {l.status === "reconnect" ? (
              <Button type="button" variant="ink" icon="link" onClick={() => setConnecting(true)}>
                Se reconnecter
              </Button>
            ) : (
              <Button type="button" variant="soft" icon="refresh" loading={busy} onClick={update}>
                Mettre à jour maintenant
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              onClick={async () => {
                await clearSchoolLink();
                bump();
                toast("École Directe déconnecté. Vos notes, devoirs et cours déjà importés restent dans Litrium.");
              }}
            >
              Déconnecter École Directe
            </Button>
          </div>
        </>
      )}
      {connecting && (
        <EcoleDirecteImport
          onClose={() => setConnecting(false)}
          onDone={(r) => {
            setConnecting(false);
            bump();
            toast(importMessage(r));
          }}
        />
      )}
    </Tile>
  );
}
