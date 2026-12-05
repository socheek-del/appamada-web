import type { MessageKey } from "../i18n";

export function errorKeyFor(code: string): MessageKey {
  switch (code) {
    case "network":
      return "errorOffline";
    case "invalid":
      return "errorInvalidPdf";
    case "invalid_audio":
      return "errorInvalidAudio";
    case "not_found":
      return "errorNotFound";
    case "withdrawn":
    case "withdrawn_at_source":
    case "revision_unavailable":
      return "errorWithdrawn";
    case "revision_changed_at_source":
      return "errorChanged";
    case "unavailable":
    case "source_unavailable":
    case "source_length_unknown":
    case "catalog_not_ready":
      return "errorUnavailable";
    default:
      return "errorGeneric";
  }
}
