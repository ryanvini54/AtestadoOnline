import { useRouterState } from "@tanstack/react-router";

const WA_NUMERO = "5511914500698";
const WA_TEXTO = "vim pelo site e preciso de ajuda";

const WA_HREF = `https://wa.me/${WA_NUMERO}?text=${encodeURIComponent(WA_TEXTO)}`;

/** Botão flutuante de WhatsApp — oculto no painel admin. */
export function WhatsAppFloatingButton() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  if (pathname.startsWith("/MfcgzQhVNZkBWLL")) return null;

  return (
    <a
      href={WA_HREF}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Ajuda no WhatsApp"
      className="wa-float-btn"
    >
      <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true" fill="currentColor">
        <path d="M16.04 3C9.05 3 3.4 8.64 3.4 15.62c0 2.2.58 4.34 1.68 6.23L3 29l7.35-1.93a12.6 12.6 0 0 0 5.69 1.37h.01c6.98 0 12.63-5.65 12.63-12.62C28.68 8.64 23.03 3 16.04 3zm0 22.98h-.01a10.5 10.5 0 0 1-5.35-1.47l-.38-.23-4.36 1.14 1.16-4.25-.25-.4a10.48 10.48 0 0 1-1.61-5.55c0-5.8 4.72-10.51 10.53-10.51 5.8 0 10.52 4.71 10.52 10.51 0 5.8-4.72 10.52-10.52 10.52zm5.77-7.87c-.32-.16-1.87-.92-2.16-1.03-.29-.1-.5-.16-.71.16-.21.32-.82 1.03-1 1.24-.18.21-.37.24-.69.08-.32-.16-1.34-.49-2.55-1.57-.94-.84-1.58-1.88-1.76-2.2-.18-.32-.02-.49.14-.65.14-.14.32-.37.48-.55.16-.18.21-.32.32-.53.1-.21.05-.4-.03-.55-.08-.16-.71-1.71-.97-2.34-.26-.62-.52-.53-.71-.54h-.6c-.21 0-.55.08-.84.4-.29.32-1.1 1.08-1.1 2.63s1.13 3.05 1.29 3.26c.16.21 2.22 3.39 5.38 4.75.75.32 1.34.52 1.8.66.76.24 1.44.2 1.98.12.6-.09 1.87-.76 2.13-1.5.26-.74.26-1.37.18-1.5-.08-.13-.29-.21-.6-.37z" />
      </svg>
    </a>
  );
}
