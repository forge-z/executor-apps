import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SHADOW_FONTES_MAX_CHAMADAS,
  SHADOW_FONTES_MAX_MS,
  bloqueioExpirado,
  devePularFonte,
  disjuntorAberto,
  excedeuTetoFonte,
  podeChamarTreg,
  proximaEtapa,
  registrarRodadaFonte,
} from '../.build/src/shadow-policy.js';

test('robô bloqueado é pulado sem provedor pago', () => {
  assert.equal(devePularFonte({ bloqueadoAteMs: 2_000, motivoBloqueio: 'robots_bloqueado' }, 1_000), true);
  assert.equal(devePularFonte({}, 1_000, 'robots_bloqueado'), true);
  assert.equal(devePularFonte({}, 1_000, 'acesso_negado_conhecido'), true);
});

test('TTL de bloqueio expira e a fonte volta para revalidação barata', () => {
  const estado = { bloqueadoAteMs: 2_000, motivoBloqueio: 'robots_indisponivel' };
  assert.equal(devePularFonte(estado, 1_999), true);
  assert.equal(devePularFonte(estado, 2_000), false);
  assert.equal(bloqueioExpirado(estado, 2_000), true);
  assert.equal(devePularFonte(estado, 2_001), false);
});

test('Treg nunca vem antes da busca e da extração de conteúdo do Exa', () => {
  assert.equal(proximaEtapa({}), 'exa_search');
  assert.equal(podeChamarTreg({ exaSearchFeita: false, exaRetornouCandidatos: true, exaContentsTentada: true, exaContentsFalhou: true }), false);
  assert.equal(proximaEtapa({ exaSearchFeita: true, exaRetornouCandidatos: true }), 'exa_contents');
  assert.equal(podeChamarTreg({ exaSearchFeita: true, exaRetornouCandidatos: true, exaContentsTentada: false, exaContentsFalhou: true }), false);
  assert.equal(podeChamarTreg({ exaSearchFeita: true, exaRetornouCandidatos: false, exaContentsTentada: true, exaContentsFalhou: true }), false);
  assert.equal(proximaEtapa({ exaSearchFeita: true, exaRetornouCandidatos: true, exaContentsTentada: true, exaContentsFalhou: true }), 'treg');
  assert.equal(podeChamarTreg({ exaSearchFeita: true, exaRetornouCandidatos: true, exaContentsTentada: true, exaContentsFalhou: true }), true);
});

test('a terceira chamada paga na mesma fonte é recusada', () => {
  const inicioMs = 10_000;
  assert.equal(excedeuTetoFonte({ chamadasPagas: 1, inicioMs, agoraMs: inicioMs + 100 }), false);
  assert.equal(excedeuTetoFonte({ chamadasPagas: 2, inicioMs, agoraMs: inicioMs + 100 }), true);
  assert.equal(excedeuTetoFonte({ chamadasPagas: 0, inicioMs, agoraMs: inicioMs + SHADOW_FONTES_MAX_MS }), true);
  assert.equal(SHADOW_FONTES_MAX_CHAMADAS, 2);
});

test('três rodadas sem ganho abrem o disjuntor por sete dias', () => {
  let estado = {};
  estado = registrarRodadaFonte(estado, false, 1_000);
  estado = registrarRodadaFonte(estado, false, 2_000);
  assert.equal(disjuntorAberto(estado, 2_001), false);
  estado = registrarRodadaFonte(estado, false, 3_000);
  assert.equal(estado.rodadasSemGanho, 3);
  assert.equal(disjuntorAberto(estado, 3_001), true);
  assert.equal(disjuntorAberto(estado, estado.pausadoAteMs - 1), true);
  assert.equal(disjuntorAberto(estado, estado.pausadoAteMs), false);
});

test('fonte com ganho zera o contador do disjuntor', () => {
  let estado = {};
  estado = registrarRodadaFonte(estado, false, 1_000);
  estado = registrarRodadaFonte(estado, false, 2_000);
  assert.equal(estado.rodadasSemGanho, 2);
  estado = registrarRodadaFonte(estado, true, 3_000);
  assert.equal(estado.rodadasSemGanho, 0);
  assert.equal(estado.pausadoAteMs, 0);
  assert.equal(disjuntorAberto(estado, 3_001), false);
});
