// SPDX-License-Identifier: MIT
/**
 * Routing, DNS and geo-asset model shared by every generated client profile.
 *
 * The rule *order* here is the contract:
 *   1. DNS inbound and port 53 -> the local DNS engine
 *   2. a configured local resolver for bypass domains (when enabled)
 *   3. private / loopback destinations -> direct
 *   4. block lists (ads, malware, phishing, porn, miners)
 *   5. bypass regions (domestic direct)
 *   6. sanction list -> anti-sanction DNS, then direct
 *   7. QUIC / UDP policy
 *   8. final proxy (or Best Ping balancer)
 *
 * Each core emits the same order in its own dialect; tests assert it.
 */

export const DEFAULT_REMOTE_DOH = 'https://8.8.8.8/dns-query';
export const DEFAULT_ANTI_DOH = 'https://9.9.9.9/dns-query';

/** Geo assets per core. Names come from the public geo dataset projects. */
export const GEO = {
  iran: {
    xray: ['geosite:category-ir', 'geoip:ir'],
    singbox: [{ geosite: 'category-ir' }, { geoip: 'ir' }],
    clash: [
      { name: 'cvs-ir-domains', behavior: 'domain', file: 'category-ir' },
      { name: 'cvs-ir-ips', behavior: 'ipcidr', file: 'ir' }
    ]
  },
  china: {
    // The public geo datasets name this category "cn", not "category-cn".
    xray: ['geosite:cn', 'geoip:cn'],
    singbox: [{ geosite: 'cn' }, { geoip: 'cn' }],
    clash: [
      { name: 'cvs-cn-domains', behavior: 'domain', file: 'cn' },
      { name: 'cvs-cn-ips', behavior: 'ipcidr', file: 'cn' }
    ]
  },
  russia: {
    xray: ['geosite:category-ru', 'geoip:ru'],
    singbox: [{ geosite: 'category-ru' }, { geoip: 'ru' }],
    clash: [
      { name: 'cvs-ru-domains', behavior: 'domain', file: 'category-ru' },
      { name: 'cvs-ru-ips', behavior: 'ipcidr', file: 'ru' }
    ]
  },
  ads: {
    xray: ['geosite:category-ads-all'],
    singbox: [{ geosite: 'category-ads-all' }],
    clash: [{ name: 'cvs-ads', behavior: 'domain', file: 'category-ads-all' }]
  },
  porn: {
    xray: ['geosite:category-porn'],
    singbox: [{ geosite: 'category-porn' }],
    clash: [{ name: 'cvs-porn', behavior: 'domain', file: 'category-porn' }]
  },
  // The public geo datasets (v2fly, Loyalsoldier, sing-geosite,
  // meta-rules-dat) do not publish malware/phishing/miner categories. Using
  // the same broad ad/abuse list keeps every generated profile loadable
  // instead of failing on a missing dataset entry.
  malware: {
    xray: ['geosite:category-ads-all'],
    singbox: [{ geosite: 'category-ads-all' }],
    clash: [{ name: 'cvs-ads', behavior: 'domain', file: 'category-ads-all' }]
  },
  phishing: {
    xray: ['geosite:category-ads-all'],
    singbox: [{ geosite: 'category-ads-all' }],
    clash: [{ name: 'cvs-ads', behavior: 'domain', file: 'category-ads-all' }]
  },
  crypto: {
    xray: ['geosite:category-ads-all'],
    singbox: [{ geosite: 'category-ads-all' }],
    clash: [{ name: 'cvs-ads', behavior: 'domain', file: 'category-ads-all' }]
  },
  sanction: {
    xray: ['geosite:openai', 'geosite:anthropic', 'geosite:google-gemini', 'geosite:github', 'geosite:gitlab', 'geosite:huggingface'],
    singbox: [
      { geosite: 'openai' },
      { geosite: 'anthropic' },
      { geosite: 'google-gemini' },
      { geosite: 'github' },
      { geosite: 'gitlab' },
      { geosite: 'huggingface' }
    ],
    clash: [{ name: 'cvs-sanction', behavior: 'domain', file: 'openai' }, { name: 'cvs-anthropic', behavior: 'domain', file: 'anthropic' }]
  }
};

/** Domains used for the anti-sanction DNS mapping in cores that need a list. */
export const SANCTION_SUFFIXES = [
  'openai.com',
  'chatgpt.com',
  'anthropic.com',
  'claude.ai',
  'gemini.google.com',
  'github.com',
  'githubusercontent.com',
  'gitlab.com',
  'huggingface.co'
];

export const SINGBOX_RULESET_BASE = 'https://raw.githubusercontent.com/SagerNet/sing-';
export const CLASH_MRS_BASE = 'https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/';

export function selectedGroups(settings) {
  const bypass = [];
  if (settings.bypassIran) bypass.push('iran');
  if (settings.bypassChina) bypass.push('china');
  if (settings.bypassRussia) bypass.push('russia');
  const block = [];
  if (settings.blockAds) block.push('ads');
  if (settings.blockMalware) block.push('malware');
  if (settings.blockPhishing) block.push('phishing');
  if (settings.blockPorn) block.push('porn');
  if (settings.blockCrypto) block.push('crypto');
  const sanction = settings.sanctionBypass ? ['sanction'] : [];
  return { bypass, block, sanction };
}

/**
 * Parse the panel's custom rule boxes. One rule per line or comma:
 *   example.com            domain suffix (matches subdomains)
 *   full:app.example.com   exact host
 *   keyword:tracker        substring
 *   regexp:^ad\d+\.        regular expression
 *   10.0.0.0/8, 1.2.3.4    IP / CIDR
 */
export function parseCustomRules(text) {
  const out = { domain: [], full: [], keyword: [], regexp: [], ip: [] };
  if (typeof text !== 'string' || !text.trim()) return out;
  for (const raw of text.split(/[\n,]+/)) {
    const rule = raw.trim();
    if (!rule) continue;
    if (/^(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?$/.test(rule) || /^[0-9a-f:]+\/\d{1,3}$/i.test(rule)) {
      out.ip.push(rule);
    } else if (/^full:/i.test(rule)) {
      out.full.push(rule.slice(5).trim());
    } else if (/^keyword:/i.test(rule)) {
      out.keyword.push(rule.slice(8).trim());
    } else if (/^regexp:/i.test(rule)) {
      out.regexp.push(rule.slice(7).trim());
    } else if (rule.startsWith('*.')) {
      out.domain.push(rule.slice(2));
    } else if (rule.startsWith('.')) {
      out.domain.push(rule.slice(1));
    } else {
      out.domain.push(rule);
    }
  }
  return out;
}

function geoXray(groups) {
  return groups.flatMap((group) => GEO[group]?.xray || []);
}

function geoXrayIps(groups) {
  return groups.flatMap((group) => (GEO[group]?.xray || []).filter((entry) => entry.startsWith('geoip:')));
}

/** Xray DNS servers, ordered by specificity. */
export function xrayDnsServers(settings, remoteDoh) {
  const { bypass, sanction } = selectedGroups(settings);
  const servers = [];
  const local = String(settings.localDnsAddress || '').trim();
  if (settings.useLocalDns && local) {
    servers.push({
      address: local,
      domains: [...geoXray(bypass), ...parseCustomRules(settings.customBypass).domain],
      ...(geoXrayIps(bypass).length ? { expectIPs: geoXrayIps(bypass) } : {}),
      skipFallback: true
    });
  }
  if (settings.sanctionBypass) {
    servers.push({
      address: settings.antiSanctionDns || DEFAULT_ANTI_DOH,
      domains: [...geoXray(sanction), ...SANCTION_SUFFIXES.map((domain) => `domain:${domain}`)],
      skipFallback: false
    });
  }
  servers.push({ address: remoteDoh });
  return servers;
}

/** Xray routing rules in the documented order. */
export function xrayRouting(settings, { proxyTag, balancerTag, blockQuic = true } = {}) {
  const { bypass, block, sanction } = selectedGroups(settings);
  const customBypass = parseCustomRules(settings.customBypass);
  const customBlock = parseCustomRules(settings.customBlock);
  const customSanction = parseCustomRules(settings.customSanction);
  const rules = [];

  rules.push({ type: 'field', inboundTag: ['dns-in'], outboundTag: 'dns-out' });
  const local = String(settings.localDnsAddress || '').trim();
  if (settings.useLocalDns && local) {
    rules.push({ type: 'field', ip: [local], port: '53', outboundTag: 'direct' });
  }
  rules.push({ type: 'field', port: '53', outboundTag: 'dns-out' });
  rules.push({ type: 'field', ip: ['geoip:private'], outboundTag: 'direct' });

  const blockDomains = [...new Set([...geoXray(block), ...customBlock.domain, ...customBlock.full.map((d) => `full:${d}`), ...customBlock.keyword.map((d) => `keyword:${d}`), ...customBlock.regexp.map((d) => `regexp:${d}`)])];
  if (blockDomains.length) rules.push({ type: 'field', domain: blockDomains, outboundTag: 'block' });
  if (customBlock.ip.length) rules.push({ type: 'field', ip: customBlock.ip, outboundTag: 'block' });

  const bypassDomains = [...new Set([...geoXray(bypass), ...customBypass.domain, ...customBypass.full.map((d) => `full:${d}`), ...customBypass.keyword.map((d) => `keyword:${d}`), ...customBypass.regexp.map((d) => `regexp:${d}`)])];
  if (bypassDomains.length) rules.push({ type: 'field', domain: bypassDomains, outboundTag: 'direct' });
  if (customBypass.ip.length) rules.push({ type: 'field', ip: customBypass.ip, outboundTag: 'direct' });

  const sanctionDomains = [...new Set([...geoXray(sanction), ...SANCTION_SUFFIXES.map((d) => `domain:${d}`), ...customSanction.domain, ...customSanction.full.map((d) => `full:${d}`)])];
  if (sanctionDomains.length) rules.push({ type: 'field', domain: sanctionDomains, outboundTag: 'direct' });

  if (blockQuic) {
    rules.push({ type: 'field', network: 'udp', port: '443', outboundTag: 'block' });
    rules.push({ type: 'field', network: 'udp', outboundTag: 'block' });
  }

  if (proxyTag) rules.push({ type: 'field', inboundTag: ['socks-in', 'http-in'], outboundTag: proxyTag });
  if (balancerTag) rules.push({ type: 'field', inboundTag: ['socks-in', 'http-in'], balancerTag });
  return rules;
}

export function singboxRuleSetFor(entry) {
  return singboxRuleSet(entry.geoip ? 'geoip' : 'geosite', entry.geoip || entry.geosite);
}

function singboxRuleSet(kind, name) {
  const repo = kind === 'geoip' ? 'geoip' : 'geosite';
  return {
    type: 'remote',
    tag: `${kind}-${name}`,
    format: 'binary',
    url: `${SINGBOX_RULESET_BASE}${repo}/rule-set/${repo}-${name}.srs`,
    download_detour: 'proxy'
  };
}

/** sing-box DNS servers, rules and rule_set definitions. */
export function singboxDns(settings, remoteDoh) {
  const { bypass, sanction } = selectedGroups(settings);
  const servers = [];
  const ruleSets = [];
  const rules = [];
  const local = String(settings.localDnsAddress || '').trim();

  if (settings.useLocalDns && local) {
    servers.push({ type: 'udp', tag: 'local', server: local, server_port: 53 });
    for (const group of bypass) {
      for (const entry of GEO[group]?.singbox || []) {
        const set = singboxRuleSet(entry.geoip ? 'geoip' : 'geosite', entry.geoip || entry.geosite);
        if (!ruleSets.some((item) => item.tag === set.tag)) {
          ruleSets.push(set);
          rules.push({ rule_set: set.tag, server: 'local' });
        }
      }
    }
  }

  // sing-box 1.11+ requires every domain-based DNS server to name a resolver
  // for its own host. A local bootstrap resolver breaks the chicken-and-egg.
  servers.push({ type: 'local', tag: 'bootstrap' });
  servers.push({ type: 'https', tag: 'remote', server: hostOf(remoteDoh), server_port: portOf(remoteDoh), path: pathOf(remoteDoh), domain_resolver: 'bootstrap' });

  if (settings.sanctionBypass) {
    const anti = settings.antiSanctionDns || DEFAULT_ANTI_DOH;
    servers.push({ type: 'https', tag: 'anti', server: hostOf(anti), server_port: portOf(anti), path: pathOf(anti), domain_resolver: 'bootstrap' });
    for (const entry of GEO.sanction.singbox) {
      const set = singboxRuleSet('geosite', entry.geosite);
      if (!ruleSets.some((item) => item.tag === set.tag)) ruleSets.push(set);
      rules.push({ rule_set: set.tag, server: 'anti' });
    }
    rules.push({ domain_suffix: SANCTION_SUFFIXES, server: 'anti' });
  }

  return { servers, rules, ruleSets };
}

/** Clash DNS policy and rule providers. */
export function clashDns(settings, remoteDoh) {
  const { bypass, sanction } = selectedGroups(settings);
  const policy = {};
  const local = String(settings.localDnsAddress || '').trim();
  if (settings.useLocalDns && local) {
    // The policy key follows the same public dataset name as the rule provider.
    for (const group of bypass) policy[`geosite:${GEO[group].clash[0].file}`] = local;
  }
  if (settings.sanctionBypass) {
    const anti = settings.antiSanctionDns || DEFAULT_ANTI_DOH;
    for (const suffix of SANCTION_SUFFIXES) policy[`+.${suffix}`] = anti;
    for (const group of sanction) for (const entry of GEO[group].clash) policy[`geosite:${entry.file}`] = anti;
  }
  return { nameserver: remoteDoh, policy };
}

export function clashProviders(settings) {
  const { bypass, block, sanction } = selectedGroups(settings);
  const providers = [];
  const add = (entry, behavior) => {
    const url = `${CLASH_MRS_BASE}${behavior === 'ipcidr' ? 'geoip' : 'geosite'}/${entry.file}.mrs`;
    if (!providers.some((provider) => provider.name === entry.name)) {
      providers.push({ name: entry.name, behavior, url });
    }
  };
  for (const group of [...bypass, ...block, ...sanction]) {
    for (const entry of GEO[group]?.clash || []) add(entry, entry.behavior);
  }
  return providers;
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^\[|\]$/g, ''); } catch { return '8.8.8.8'; }
}
function portOf(url) {
  try { return Number(new URL(url).port) || 443; } catch { return 443; }
}
function pathOf(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}` || '/dns-query';
  } catch { return '/dns-query'; }
}
