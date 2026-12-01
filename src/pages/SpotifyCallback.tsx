// Volta do login do Spotify: guarda os tokens no aparelho e retorna à mesa.
import React, { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { completeSpotifyLogin } from "spotify/auth";
import { Spinner } from "ui/bits";

export function SpotifyCallbackPage() {
  const { search } = useLocation();
  const navigate = useNavigate();
  const [err, setErr] = useState("");

  useEffect(() => {
    let alive = true;
    completeSpotifyLogin(search)
      .then((returnTo) => alive && navigate(returnTo, { replace: true }))
      .catch((e) => alive && setErr(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [search, navigate]);

  if (!err) return <Spinner label="Conectando ao Spotify…" />;
  return (
    <main style={{ maxWidth: 420, margin: "0 auto", padding: 24, display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="gm-error gm-error--dark" role="alert">{err}</div>
      <Link to="/mesas" className="gm-btn gm-btn--gold" style={{ height: 44 }}>Voltar para minhas mesas</Link>
    </main>
  );
}
