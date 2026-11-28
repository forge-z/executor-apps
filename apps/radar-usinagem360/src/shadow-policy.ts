/** Decisões de custo da camada sombra, sem dependência do runtime do Executor. */

export const SHADOW_FONTES_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const SHADOW_FONTES_MAX_CHAMADAS = 2;
export const SHADOW_FONTES_MAX_MS = 15_000;
export const SHADOW_DISJUNTOR_RODADAS = 3;

export const MOTIVOS_BLOQUEIO_ESTRUTURAL = [
  "robots_bloqueado",
  "robots_indisponivel",
  "acesso_negado",
  "acesso_negado_conhecido",
] as const;
export type MotivoBloqueioEstrutural =
  (typeof MOTIVOS_BLOQUEIO_ESTRUTURAL)[number];

export interface EstadoFonteSombra {
  bloqueadoAteMs?: number | null;
  motivoBloqueio?: string | null;
  rodadasSemGanho?: number | null;
  pausadoAteMs?: number | null;
}

const numero = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;

export function motivoBloqueioEstrutural(
  motivo: string | null | undefined,
): motivo is MotivoBloqueioEstrutural {
  return (
    !!motivo &&
    (MOTIVOS_BLOQUEIO_ESTRUTURAL as readonly string[]).includes(motivo)
  );
}

/** O disjuntor abre na terceira rodada negativa; um TTL expirado permite nova avaliação. */
export function disjuntorAberto(
  estado: EstadoFonteSombra | null | undefined,
  agoraMs: number,
): boolean {
  const pausadoAte = numero(estado?.pausadoAteMs);
  if (pausadoAte) return pausadoAte > agoraMs;
  return numero(estado?.rodadasSemGanho) >= SHADOW_DISJUNTOR_RODADAS;
}

/** Bloqueios estruturais vigentes e o disjuntor impedem qualquer chamada paga. */
export function devePularFonte(
  estado: EstadoFonteSombra | null | undefined,
  agoraMs: number,
  motivoAtual?: string | null,
): boolean {
  if (disjuntorAberto(estado, agoraMs)) return true;
  if (motivoBloqueioEstrutural(motivoAtual)) return true;
  return numero(estado?.bloqueadoAteMs) > agoraMs;
}

/** TTL vencido: a fonte pode voltar, mas primeiro passa por preflight direto e gratuito. */
export function bloqueioExpirado(
  estado: EstadoFonteSombra | null | undefined,
  agoraMs: number,
): boolean {
  const ate = numero(estado?.bloqueadoAteMs);
  return ate > 0 && ate <= agoraMs;
}

export interface TetoFonte {
  chamadasPagas: number;
  inicioMs: number;
  agoraMs: number;
  maxChamadas?: number;
  maxMs?: number;
}

/** Teto conservador: com duas chamadas já feitas, a terceira é recusada antes de sair. */
export function excedeuTetoFonte(teto: TetoFonte): boolean {
  return (
    teto.chamadasPagas >= (teto.maxChamadas ?? SHADOW_FONTES_MAX_CHAMADAS) ||
    teto.agoraMs - teto.inicioMs >= (teto.maxMs ?? SHADOW_FONTES_MAX_MS)
  );
}

export interface TrilhaProvedor {
  exaSearchFeita?: boolean;
  exaRetornouCandidatos?: boolean;
  exaContentsTentada?: boolean;
  exaContentsFalhou?: boolean;
}

/** Treg é fallback terminal, nunca descoberta nem primeiro extrator. */
export function podeChamarTreg(trilha: TrilhaProvedor): boolean {
  return !!(
    trilha.exaSearchFeita &&
    trilha.exaRetornouCandidatos &&
    trilha.exaContentsTentada &&
    trilha.exaContentsFalhou
  );
}

/** Próxima etapa da trilha paga estrita: exa_search → exa_contents → treg. */
export function proximaEtapa(
  trilha: TrilhaProvedor,
): "exa_search" | "exa_contents" | "treg" | null {
  if (!trilha.exaSearchFeita) return "exa_search";
  if (!trilha.exaRetornouCandidatos) return null;
  if (!trilha.exaContentsTentada) return "exa_contents";
  return podeChamarTreg(trilha) ? "treg" : null;
}

/** Registra uma rodada efetivamente avaliada; ganho zera a sequência e fecha o disjuntor. */
export function registrarRodadaFonte(
  estado: EstadoFonteSombra | null | undefined,
  ganhou: boolean,
  agoraMs: number,
): EstadoFonteSombra {
  if (ganhou)
    return {
      ...estado,
      rodadasSemGanho: 0,
      pausadoAteMs: 0,
    };
  const rodadas = numero(estado?.rodadasSemGanho) + 1;
  return {
    ...estado,
    rodadasSemGanho: rodadas,
    pausadoAteMs:
      rodadas >= SHADOW_DISJUNTOR_RODADAS
        ? agoraMs + SHADOW_FONTES_TTL_MS
        : 0,
  };
}
