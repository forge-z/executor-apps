/**
 * Inventário ativo completo depois do merge de catálogos (editorial/config/sources.yaml +
 * agentes/hark/config/sources-hark.yaml + supplemental_sources do triage.yaml), vetos,
 * source_overrides do triage.yaml e patches da pré-coleta (unify_portal_cni, _PUBLICATION_FEEDS,
 * _DIRECT_SOURCE_OVERRIDES, collection.exclude/skip_daily). Base af1ba3a5.
 *
 * `role` = classificação `coleta` original do catálogo; `bucket` = destino efetivo na pré-coleta.
 * `parser` = implementação nativa deste app; `gap` explica quando não há parser nativo
 * (a fonte entra em `falhas` e em `fontes_para_agente`, nunca conta como sucesso).
 */

export type Bucket = "script" | "agent" | "excluded";
export type Parser =
  | "rss"
  | "json_api"
  | "html"
  | "anfavea"
  | "dn_solutions"
  | "okuma"
  | "seco"
  | "gap"
  | "none";

export interface SourceDef {
  readonly id: string;
  readonly nome: string;
  readonly bucket: Bucket;
  readonly role: "script" | "agente";
  readonly endpoint: string;
  readonly tipo: "listagem" | "busca" | "documento";
  readonly is_national: boolean;
  readonly topic_scope: readonly string[];
  readonly parser: Parser;
  readonly gap?: string;
  readonly allowed_paths?: readonly string[];
  readonly link_pattern?: string;
  readonly structured_dates?: boolean;
  readonly category?: string;
  readonly note?: string;
}

const UI = ["Usinagem", "Indústria"] as const;
const U = ["Usinagem"] as const;
const TI = ["Tecnologia", "Indústria"] as const;
const IN = ["Indústria", "Negócios"] as const;

type Row = [
  id: string,
  nome: string,
  endpoint: string,
  national: boolean,
  topics: readonly string[],
  extra?: Partial<SourceDef>,
];

const rss = (rows: Row[]): SourceDef[] =>
  rows.map(([id, nome, endpoint, is_national, topic_scope, extra]) => ({
    id,
    nome,
    endpoint,
    is_national,
    topic_scope,
    bucket: "script",
    role: "script",
    tipo: "listagem",
    parser: "rss",
    ...extra,
  }));
const html = (rows: Row[]): SourceDef[] =>
  rows.map(([id, nome, endpoint, is_national, topic_scope, extra]) => ({
    id,
    nome,
    endpoint,
    is_national,
    topic_scope,
    bucket: "script",
    role: "script",
    tipo: "listagem",
    parser: "html",
    ...extra,
  }));
const agent = (rows: Row[]): SourceDef[] =>
  rows.map(([id, nome, endpoint, is_national, topic_scope, extra]) => ({
    id,
    nome,
    endpoint,
    is_national,
    topic_scope,
    bucket: "agent",
    role: "agente",
    tipo: "listagem",
    parser: "none",
    ...extra,
  }));

export const SOURCES: readonly SourceDef[] = [
  // ---- script: RSS/Atom (32)
  ...rss([
    [
      "azom",
      "AZoM (Materiais)",
      "https://www.azom.com/syndication.axd?format=rss",
      false,
      UI,
    ],
    ["bener", "Bener", "https://bener.com.br/feed/", true, UI],
    [
      "canadian_metalworking",
      "Canadian Metalworking",
      "https://www.canadianmetalworking.com/metal_fabricating_news.rss",
      false,
      UI,
    ],
    ["embrapii", "EMBRAPII", "https://embrapii.org.br/feed/", true, UI],
    ["etmm", "ETMM", "https://www.etmm-online.com/rss.xml", false, UI],
    [
      "factory_journal",
      "Factory Journal (JP)",
      "https://factoryjournal.jp/feed/",
      false,
      UI,
    ],
    ["fapesp", "Agência FAPESP", "https://agencia.fapesp.br/rss", true, UI],
    [
      "globo_rural",
      "Globo Rural",
      "https://globorural.globo.com/rss/globorural/maquinas-agricolas/",
      true,
      UI,
    ],
    ["interform", "InterForm", "https://interform.com.br/feed/", true, UI],
    [
      "manufacturing_dive",
      "Manufacturing Dive",
      "https://www.manufacturingdive.com/feeds/news/",
      false,
      UI,
    ],
    [
      "manufacturing_tomorrow",
      "Manufacturing Tomorrow",
      "https://www.manufacturingtomorrow.com/rss/news",
      false,
      UI,
    ],
    [
      "metalworking_de",
      "Metalworking Deutschland",
      "https://www.metalworkingmag.de/news/feed",
      false,
      UI,
    ],
    [
      "metrology_news",
      "Metrology News",
      "https://metrology.news/feed/",
      false,
      UI,
    ],
    [
      "mm_maschinenmarkt",
      "MM MaschinenMarkt",
      "https://www.maschinenmarkt.vogel.de/rss/news.xml",
      false,
      UI,
    ],
    [
      "mm_zerspanung",
      "MM Zerspanung",
      "https://www.zerspanung-maschinenmarkt.de/rss/news.xml",
      false,
      UI,
    ],
    [
      "money_times_industria",
      "Money Times Indústria",
      "https://www.moneytimes.com.br/tag/industria/feed/",
      true,
      UI,
    ],
    ["mtdcnc", "MTDCNC", "https://mtdcnc.com/feed/", false, UI],
    [
      "nist_manufacturing",
      "NIST Manufacturing",
      "https://www.nist.gov/news-events/manufacturing/rss.xml",
      false,
      UI,
    ],
    [
      "nist_materials",
      "NIST Materials",
      "https://www.nist.gov/news-events/materials/rss.xml",
      false,
      UI,
    ],
    [
      "nist_metrology",
      "NIST Metrology",
      "https://www.nist.gov/news-events/metrology/rss.xml",
      false,
      UI,
    ],
    [
      "printing_3d_ind",
      "3D Printing Industry",
      "https://3dprintingindustry.com/feed/",
      false,
      UI,
    ],
    [
      "robotics_tomorrow",
      "Robotics Tomorrow",
      "https://www.roboticstomorrow.com/rss/news",
      false,
      UI,
    ],
    ["romi", "Romi", "https://www.romi.com/feed", true, UI],
    [
      "supply_chain_dive",
      "Supply Chain Dive",
      "https://www.supplychaindive.com/feeds/news/",
      false,
      UI,
    ],
    [
      "tct_magazine",
      "TCT Magazine",
      "https://www.tctmagazine.com/rss/",
      false,
      UI,
    ],
    [
      "the_fabricator",
      "The Fabricator",
      "https://www.thefabricator.com/metal_fabricating_news.rss",
      false,
      UI,
    ],
    [
      "ctemag_articles",
      "Cutting Tool Engineering",
      "https://www.ctemag.com/feed",
      false,
      U,
    ],
    [
      "heat_treat_today",
      "Heat Treat Today",
      "https://www.heattreattoday.com/feed/",
      false,
      ["Indústria", "Usinagem"],
    ],
    ["vdw_rss", "VDW RSS", "https://vdw.de/en/feed/", false, UI],
    [
      "aco_brasil",
      "Instituto Aço Brasil",
      "https://www.acobrasil.org.br/site/feed/?post_type=noticia",
      true,
      ["Indústria"],
      {
        structured_dates: true,
        note: "Hark: listagem HTML substituída pelo feed oficial (_PUBLICATION_FEEDS).",
      },
    ],
    [
      "agencia_brasil_economia",
      "Agência Brasil — Economia",
      "https://agenciabrasil.ebc.com.br/rss/economia/feed.xml",
      true,
      IN,
      {
        structured_dates: true,
        note: "Hark: listagem HTML substituída pelo feed oficial (_PUBLICATION_FEEDS).",
      },
    ],
    [
      "autodata",
      "AutoData",
      "https://www.autodata.com.br/feed/",
      true,
      ["Indústria", "Usinagem"],
      { note: "supplemental_sources do triage.yaml" },
    ],
  ]),
  // ---- script: API JSON (1). Cobre também a CNI (unify_portal_cni).
  {
    id: "portal_industria",
    nome: "Portal da Indústria",
    bucket: "script",
    role: "script",
    endpoint: "https://noticias.portaldaindustria.com.br/api/noticias/",
    tipo: "listagem",
    is_national: true,
    topic_scope: UI,
    parser: "json_api",
    link_pattern: "/noticias/",
    note: "API JSON (results/titulo/url/data_publicacao/lead); cobre CNI sem leitura duplicada.",
  },
  // ---- script: HTML (25; 24 genéricas + seco_newsroom com parser próprio do bloco noscript)
  ...html([
    [
      "bndes",
      "Agência BNDES",
      "https://agenciadenoticias.bndes.gov.br/",
      true,
      UI,
    ],
    [
      "expomafe",
      "EXPOMAFE",
      "https://www.expomafe.com.br/imprensa/releases/",
      true,
      UI,
    ],
    [
      "feimec",
      "FEIMEC",
      "https://www.feimec.com.br/imprensa/releases-feimec/",
      true,
      UI,
    ],
    [
      "machinery_market",
      "Machinery Market",
      "https://www.machinery-market.co.uk/archive.aspx?t=news",
      false,
      UI,
      { allowed_paths: ["/news/"] },
    ],
    [
      "siemens_press",
      "Siemens Press",
      "https://press.siemens.com/global/en",
      false,
      TI,
      {
        allowed_paths: [
          "/global/en/pressrelease/",
          "/global/en/press-release/",
        ],
      },
    ],
    [
      "sumitomo_tool",
      "Sumitomo Electric",
      "https://www.sumitool.com/en/news/",
      false,
      U,
      { allowed_paths: ["/en/news/"] },
    ],
    [
      "vdw_press",
      "VDW press",
      "https://vdw.de/en/communications/press-releases/",
      false,
      UI,
      { allowed_paths: ["/en/"] },
    ],
    [
      "heller_press",
      "HELLER",
      "https://www.heller.biz/en/company/newsroom",
      false,
      U,
      { allowed_paths: ["/en/news/", "/en/company/newsroom/"] },
    ],
    [
      "grob_press",
      "GROB",
      "https://www.grobgroup.com/pt/noticias-midia/imprensa/comunicados-de-imprensa/",
      false,
      UI,
      {
        role: "agente",
        allowed_paths: ["/pt/noticias-midia/imprensa/presstexts/article/"],
        note: "_DIRECT_SOURCE_OVERRIDES: agente → script, rota pt",
      },
    ],
    [
      "mazak_press",
      "Mazak",
      "https://www.mazak.com/us-en/news-media/news/",
      false,
      U,
      { allowed_paths: ["/us-en/news-media/news/"] },
    ],
    [
      "makino_press",
      "Makino",
      "https://www.makino.com/en-us/newsroom/press-releases",
      false,
      U,
      {
        allowed_paths: ["/en-us/newsroom/press-releases/"],
        link_pattern: "/newsroom/press-releases/",
      },
    ],
    [
      "emag_newsroom",
      "EMAG",
      "https://www.emag.com/company/news-media/",
      false,
      U,
      { allowed_paths: ["/company/news-media/"] },
    ],
    [
      "guhring_newsroom",
      "Gühring",
      "https://guehring.com/de-en/news-media/newsroom/",
      false,
      U,
      { allowed_paths: ["/de-en/"] },
    ],
    [
      "osg_news",
      "OSG",
      "https://www.osg.co.jp/en/news/",
      false,
      U,
      { allowed_paths: ["/en/news/"] },
    ],
    [
      "seco_newsroom",
      "Seco Tools",
      "https://www.secotools.com/article/news",
      false,
      U,
      {
        parser: "seco",
        allowed_paths: ["/article/news_and_media/", "/article/"],
      },
    ],
    [
      "mapal_news",
      "MAPAL",
      "https://mapal.com/en/news-press/",
      false,
      U,
      { allowed_paths: ["/en/news-press/", "/a/", "/en-us/a/", "/pt-br/a/"] },
    ],
    [
      "taegutec_newproducts",
      "TaeguTec",
      "https://www.taegutec.com/pages/en/information/new-products/",
      false,
      U,
      { allowed_paths: ["/pages/en/information/new-products"] },
    ],
    [
      "emerson_news",
      "Emerson",
      "https://www.emerson.com/en/corporate/news",
      false,
      TI,
      { allowed_paths: ["/en/corporate/news/"] },
    ],
    [
      "mitsubishi_electric_pr",
      "Mitsubishi Electric PR",
      "https://www.mitsubishielectric.com/en/pr/",
      false,
      TI,
      { allowed_paths: ["/en/pr/"] },
    ],
    [
      "mitsubishi_electric_fa_us",
      "Mitsubishi Electric FA US",
      "https://us.mitsubishielectric.com/fa/en/about-us/news-center/press-releases/",
      false,
      TI,
      {
        allowed_paths: [
          "/fa/en/about-us/news-center/press-releases/",
          "/fa/en/news-and-events/",
        ],
      },
    ],
    [
      "honeywell_news",
      "Honeywell",
      "https://www.honeywell.com/us/en/news",
      false,
      TI,
      {
        allowed_paths: ["/us/en/news/press-releases/", "/us/en/news/articles/"],
      },
    ],
    [
      "industria40",
      "Canal Indústria 4.0",
      "https://www.industria40.ind.br/noticias",
      true,
      ["Tecnologia", "Indústria", "Usinagem"],
      {
        allowed_paths: ["/noticias", "/artigo"],
        note: "habilitada por exceção de domínio no catálogo",
      },
    ],
    [
      "valor_empresas",
      "Valor Econômico — Empresas",
      "https://valor.globo.com/empresas/",
      true,
      ["Negócios", "Indústria"],
      {
        note: "Hark; paywall parcial: só o que a página entrega, sem contorno",
      },
    ],
    [
      "valor_brasil",
      "Valor Econômico — Brasil",
      "https://valor.globo.com/brasil/",
      true,
      IN,
      { note: "Hark; paywall parcial: só o que a página entrega" },
    ],
    [
      "alpha_autos",
      "Alpha Autos",
      "https://alphaautos.com.br/noticias",
      true,
      ["Negócios"],
      { link_pattern: "/20\\d{2}/\\d{2}/[^/?]+" },
    ],
  ]),
  // ---- script com listagens HTML específicas
  {
    id: "anfavea",
    nome: "Anfavea",
    bucket: "script",
    role: "script",
    endpoint: "https://anfavea.com.br/site/imprensa/",
    tipo: "listagem",
    is_national: true,
    topic_scope: IN,
    parser: "anfavea",
  },
  {
    id: "okuma_jp_news",
    nome: "Okuma JP",
    bucket: "script",
    role: "agente",
    endpoint: "https://www.okuma.co.jp/english/news/",
    tipo: "listagem",
    is_national: false,
    topic_scope: U,
    parser: "okuma",
    allowed_paths: ["/english/news/"],
  },
  {
    id: "dn_solutions_news",
    nome: "DN Solutions",
    bucket: "script",
    role: "script",
    endpoint: "https://www.dn-solutions.com/eu/board/news/newsList.do",
    tipo: "listagem",
    is_national: false,
    topic_scope: U,
    parser: "dn_solutions",
    allowed_paths: ["/eu/board/news/"],
  },
  // ---- agente (30): fontes_para_agente com motivo catalogo_agente
  ...agent([
    [
      "abb_media",
      "ABB",
      "https://www.abb.com/global/en/company/media",
      false,
      TI,
      { note: "listagem depende de JavaScript" },
    ],
    ["abdi", "ABDI", "https://www.abdi.com.br/noticias/", true, UI],
    ["abdi_rss", "ABDI", "https://www.abdi.com.br/feed/", true, UI],
    [
      "abimaq",
      "ABIMAQ",
      "https://abimaq.org.br/blogmaq",
      true,
      UI,
      { note: "403 recorrente por HTTP" },
    ],
    [
      "dmg_mori_news",
      "DMG MORI",
      "https://en.dmgmori.com/news-and-media/news",
      false,
      UI,
      { note: "listagem depende de JavaScript" },
    ],
    [
      "ibge",
      "Agência IBGE",
      "https://agenciadenoticias.ibge.gov.br/",
      true,
      UI,
      { note: "403 recorrente no coletor" },
    ],
    [
      "informaq",
      "InformaQ / ABIMAQ",
      "https://informaq.abimaq.org.br/feed/",
      true,
      UI,
      { note: "403 recorrente por HTTP" },
    ],
    [
      "walter_press",
      "Walter",
      "https://www.walter-tools.com/en-gb/company/press",
      false,
      U,
      { note: "collection.skip_daily; needs_js" },
    ],
    [
      "iscar_press",
      "Iscar",
      "https://www.iscar.com/Press",
      false,
      U,
      {
        note: "collection.skip_daily; needs_js; exclude_url_pattern iscar.com/lmsdev",
      },
    ],
    [
      "mmc_carbide_gb",
      "Mitsubishi Materials Tools",
      "https://www.mmc-carbide.com/gb/newproduct",
      false,
      U,
    ],
    [
      "mmc_carbide_jp",
      "Mitsubishi Materials Tools",
      "https://www.mmc-carbide.com/en_jp/newproduct/2026_list/202605_newproducts",
      false,
      U,
    ],
    [
      "abb_robotics",
      "ABB Robotics",
      "https://www.abb.com/global/en/areas/robotics/news-and-media",
      false,
      TI,
    ],
    ["vale_press", "Vale", "https://vale.com/pt/imprensa", true, IN],
    [
      "abve",
      "ABVE",
      "https://abve.org.br/abve-data/noticias/",
      true,
      ["Negócios", "Tecnologia"],
    ],
    [
      "smm_metal",
      "SMM — Shanghai Metals Market",
      "https://news.metal.com/",
      false,
      IN,
      { category: "metais_raros" },
    ],
    [
      "ctia_tungsten",
      "CTIA / Chinatungsten Online",
      "https://www.ctia.com.cn/en/news/",
      false,
      ["Indústria"],
      { category: "metais_raros" },
    ],
    [
      "asian_metal",
      "Asian Metal",
      "https://wap.asianmetal.com/news/productNewsEn.am?pId=53",
      false,
      ["Indústria"],
      { category: "metais_raros", note: "context_only" },
    ],
    [
      "fastmarkets_ref",
      "Fastmarkets (referência MB-W-0001)",
      "https://www.fastmarkets.com/metals-and-mining/",
      false,
      ["Indústria"],
      { category: "metais_raros", note: "context_only; pago, não coletar" },
    ],
    [
      "brasil_mineral",
      "Brasil Mineral",
      "https://brasilmineral.com.br/tungstenio",
      true,
      IN,
      { category: "metais_raros" },
    ],
    [
      "comex_stat",
      "Comex Stat (MDIC)",
      "https://comexstat.mdic.gov.br/",
      true,
      IN,
      { tipo: "busca", category: "metais_raros", note: "context_only" },
    ],
    [
      "logweb",
      "Portal Logweb — Expansão",
      "https://logweb.com.br/categoria/conteudo/expansao/",
      true,
      ["Negócios", "Indústria"],
    ],
    [
      "ipea_carta",
      "Ipea — Carta de Conjuntura",
      "https://www.ipea.gov.br/cartadeconjuntura/",
      true,
      ["Negócios", "Indústria"],
    ],
    [
      "exa_sup_imd",
      "Industrial Machinery Digest",
      "https://www.industrialmachinerydigest.com/",
      false,
      U,
      { tipo: "busca" },
    ],
    [
      "exa_sup_autoindustria",
      "AutoIndústria",
      "https://www.autoindustria.com.br/",
      true,
      ["Indústria"],
      { tipo: "busca" },
    ],
    [
      "exa_sup_cenarioenergia",
      "Cenário Energia",
      "https://www.cenarioenergia.com.br/",
      true,
      ["Indústria"],
      { tipo: "busca" },
    ],
    [
      "exa_sup_3dsystems",
      "3D Systems",
      "https://www.3dsystems.com/",
      false,
      U,
      { tipo: "busca" },
    ],
    [
      "exa_sup_fanucamerica",
      "FANUC America",
      "https://www.fanucamerica.com/",
      false,
      U,
      { tipo: "busca" },
    ],
    [
      "exa_sup_prnewswire",
      "PR Newswire industrial",
      "https://www.prnewswire.com/",
      false,
      U,
      { tipo: "busca" },
    ],
    [
      "exa_sup_rockwell",
      "Rockwell Automation",
      "https://www.rockwellautomation.com/",
      false,
      U,
      { tipo: "busca" },
    ],
    [
      "exa_sup_businesswire",
      "Business Wire industrial",
      "https://www.businesswire.com/",
      false,
      U,
      { tipo: "busca" },
    ],
  ]),
  // ---- excluídas (2)
  {
    id: "cnc_west",
    nome: "CNC West",
    bucket: "excluded",
    role: "script",
    endpoint: "https://www.cnc-west.com/feed/",
    tipo: "listagem",
    is_national: false,
    topic_scope: UI,
    parser: "rss",
    note: "collection.exclude (exclusão editorial do lote)",
  },
  {
    id: "cni",
    nome: "CNI",
    bucket: "excluded",
    role: "script",
    endpoint: "https://noticias.portaldaindustria.com.br/api/noticias/",
    tipo: "listagem",
    is_national: true,
    topic_scope: UI,
    parser: "json_api",
    note: "unify_portal_cni: coberta pela API do portal_industria",
  },
];

export const REFUSED: ReadonlyArray<{
  source_id: string;
  fonte: string;
  motivo: string;
}> = [
  {
    source_id: "aranda_ccm",
    fonte: "Corte e Conformação",
    motivo: "Portal concorrente proibido pela regra editorial.",
  },
  {
    source_id: "aranda_mm",
    fonte: "Máquinas e Metais",
    motivo: "Portal concorrente proibido pela regra editorial.",
  },
  {
    source_id: "automacao_industrial",
    fonte: "Automação Industrial",
    motivo: "Fonte vetada por Alexandre.",
  },
  {
    source_id: "cimm",
    fonte: "Grupo CIMM",
    motivo: "Portal concorrente proibido pela regra editorial.",
  },
  {
    source_id: "cimm_rss",
    fonte: "CIMM",
    motivo: "Portal concorrente proibido pela regra editorial.",
  },
  {
    source_id: "industria_news",
    fonte: "Indústria News",
    motivo:
      "Portal concorrente proibido pela regra editorial; originou a pauta de calçados descartada em 24/08/2026.",
  },
  {
    source_id: "manufatura_digital",
    fonte: "Manufatura Digital",
    motivo: "Portal concorrente proibido pela regra editorial.",
  },
  {
    source_id: "metalica",
    fonte: "Portal Metálica",
    motivo: "Portal concorrente proibido pela regra editorial.",
  },
  {
    source_id: "mundo_usinagem",
    fonte: "O Mundo da Usinagem",
    motivo: "Portal concorrente proibido pela regra editorial.",
  },
  {
    source_id: "mundo_usinagem_rss",
    fonte: "O Mundo da Usinagem",
    motivo: "Portal concorrente proibido pela regra editorial.",
  },
  {
    source_id: "revista_ferramental",
    fonte: "Revista Ferramental",
    motivo: "Fonte vetada por Alexandre.",
  },
  {
    source_id: "siderurgia_brasil",
    fonte: "Siderurgia Brasil",
    motivo: "Portal concorrente proibido pela regra editorial.",
  },
  {
    source_id: "tecc",
    fonte: "TECC",
    motivo: "Portal concorrente proibido pela regra editorial.",
  },
  {
    source_id: "usinagem_brasil",
    fonte: "Usinagem Brasil",
    motivo: "Portal concorrente proibido pela regra editorial.",
  },
];

export function inventoryCounts() {
  const by = (b: Bucket) => SOURCES.filter((s) => s.bucket === b).length;
  return {
    script: by("script"),
    agent: by("agent"),
    excluded: by("excluded"),
    total: SOURCES.length,
    refused: REFUSED.length,
  };
}

/** Origens HTTPS exatas que a fonte pode buscar (listagem e matérias na mesma origem). */
export function sourceOrigins(source: SourceDef): string[] {
  try {
    const u = new URL(source.endpoint);
    return u.protocol === "https:" ? [u.origin] : [];
  } catch {
    return [];
  }
}

/** script_sources.source_for_agent, com os campos e a ordem do baseline. */
export function sourceForAgent(
  source: SourceDef,
  motivo: string,
  streak: number,
) {
  const endpoint = new URL(source.endpoint);
  const isDocument = /\.(pdf|png|jpe?g|webp)$/i.test(endpoint.pathname);
  const tipo =
    source.tipo === "busca" ? "busca" : isDocument ? "documento" : source.tipo;
  const url =
    tipo === "busca"
      ? `${endpoint.protocol}//${endpoint.host}/`
      : source.endpoint;
  return {
    source_id: source.id,
    nome: source.nome || source.id,
    tipo,
    url,
    dominio: endpoint.hostname.replace(/^www\./, ""),
    is_national: Boolean(source.is_national),
    topic_scope: [...source.topic_scope],
    motivo,
    consecutive_days: Math.trunc(streak || 0),
  };
}
