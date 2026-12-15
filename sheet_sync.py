"""Sincronia bidirecional: obras do portal (Supabase) <-> planilha Google (obras_prioritarias).

Como funciona
-------------
* A cada ciclo (padrão: 60 s) lê a aba da planilha e as obras do projeto no banco.
* As linhas são casadas pelo campo de ID da obra (padrão: campo "ID", id "codigo").
* Guarda em data/sheet-sync-state.json o último valor sincronizado de cada célula
  ("base"). Assim sabe de que lado veio cada mudança:
    - mudou só no portal   -> grava na planilha;
    - mudou só na planilha -> grava no portal (aparece na Auditoria como
      "Planilha Google (sincronização)");
    - mudou nos dois lados -> conflito: vence o lado configurado em "conflito"
      (padrão: portal) e o caso é registrado no relatório.
* Obra nova no portal (com ID) -> nova linha na planilha.
  Linha nova na planilha (com ID e nome) -> nova obra no portal.
  Exclusões NÃO são propagadas: apenas aparecem no relatório.
* Células com fórmula na planilha nunca são sobrescritas.

Planilhas conectadas pelo portal
--------------------------------
Quando alguém importa obras por um link do Google Sheets e deixa marcada a opção
"Manter portal e planilha sincronizados", o projeto recebe "sheetSync" em app_state
(planilhaId, campoId). Cada ciclo sincroniza também todos esses projetos, cada um com
a própria base (chave planilha|projeto). Na primeira sincronia de um projeto conectado,
as diferenças são resolvidas a favor da planilha: ao conectar um projeto que já existia,
edições feitas na planilha depois da importação não são apagadas (num projeto recém-importado
os dois lados são iguais). Obras que só existem no portal ficam só no relatório.
A planilha precisa estar compartilhada como Editor com o e-mail da conta de serviço.

Configuração: data/sheet-sync.json (ver LEIA-ME-SINCRONIA-PLANILHA.md). Para sincronizar
só as planilhas conectadas pelo portal, basta preencher credenciais e service_role_key
(planilha_id e projeto_id podem ficar vazios).
Uso manual:   python sheet_sync.py --uma-vez        (executa um ciclo)
              python sheet_sync.py --todas          (todas as planilhas, inclusive as conectadas pelo portal)
              python sheet_sync.py --relatorio      (só compara, não grava nada)
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import re
import sys
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / 'data'
CONFIG_FILE = DATA_DIR / 'sheet-sync.json'
STATE_FILE = DATA_DIR / 'sheet-sync-state.json'
REPORT_FILE = DATA_DIR / 'sheet-sync-relatorio.json'
LOG_FILE = DATA_DIR / 'sheet-sync.log'

# Campos gravados em colunas próprias da tabela public.obras (o resto vai em "dados").
STANDARD_COLUMNS = {'nome', 'status', 'valor', 'executado', 'prazo', 'responsavel', 'progresso', 'proxima', 'orgao'}
DATE_COLUMNS = {'prazo'}
NUMERIC_TYPES = {'currency', 'number'}

# Mesmos apelidos usados pela importação do portal (public/base/app.js).
SYS_ALIASES = {
    'nome': ['nomedaobra', 'nomedoprojeto', 'obra', 'titulo', 'empreendimento', 'descricao', 'denominacao'],
    'status': ['status', 'situacao', 'posicao', 'fase'],
    'etapa': ['etapa', 'macroetapa'],
    'valor': ['valor', 'investimento', 'investimentoprevisto', 'orcamento',
              'valorestimadoexecucaoprojeto', 'valorestimadoexecucaoobra'],
    'executado': ['executado', 'valorexecutado', 'gasto', 'pago'],
    'prazo': ['prazo', 'prazodeentrega', 'dataentrega', 'prazodaproximaprovidencia', 'previsao'],
    'responsavel': ['responsavel', 'gestor', 'fiscal'],
    'progresso': ['progresso', 'avancofisico', 'avanco', 'execucao', 'percentualexecucao'],
    'proxima': ['proxima', 'proximaprovidencia', 'providencia', 'acao'],
    'orgao': ['orgao', 'secretaria', 'unidade'],
}

DEFAULT_CONFIG = {
    'ativo': True,
    'planilha_id': '',
    'aba': '',                       # vazio = detectar a aba pelos cabeçalhos
    'projeto_id': '',
    'credenciais': 'data/google-service-account.json',
    'supabase_url': 'http://127.0.0.1:54321',
    'service_role_key': '',          # ou variável de ambiente SECAP_SERVICE_ROLE_KEY
    'intervalo_segundos': 60,
    'primeira_sincronia': 'relatorio',   # relatorio | portal | planilha
    'conflito': 'portal',                # portal | planilha
    'campo_id': 'codigo',
    'campos_ignorados': ['responsavel'],
    'criar_obras_da_planilha': True,
    'criar_linhas_do_portal': True,
}


class SyncError(Exception):
    pass


# ----------------------------------------------------------------------------- utilidades

def log(msg: str) -> None:
    line = f'[{dt.datetime.now():%Y-%m-%d %H:%M:%S}] {msg}'
    try:
        print('[planilha] ' + msg, flush=True)
    except UnicodeEncodeError:
        # Console do Windows (cp1252) não imprime "→": troca o caractere em vez de falhar o ciclo.
        enc = getattr(sys.stdout, 'encoding', None) or 'ascii'
        print(('[planilha] ' + msg).encode(enc, 'replace').decode(enc), flush=True)
    try:
        DATA_DIR.mkdir(exist_ok=True)
        with LOG_FILE.open('a', encoding='utf-8') as fh:
            fh.write(line + '\n')
    except OSError:
        pass


def write_json(path: Path, payload) -> None:
    DATA_DIR.mkdir(exist_ok=True)
    tmp = path.with_suffix(path.suffix + '.tmp')
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding='utf-8')
    os.replace(tmp, path)


def norm_header(text) -> str:
    s = unicodedata.normalize('NFD', str(text or '').lower())
    s = ''.join(c for c in s if unicodedata.category(c) != 'Mn')
    return re.sub(r'[^a-z0-9]', '', s)


def http(method: str, url: str, headers=None, body=None, timeout=60):
    hdrs = dict(headers or {})
    data = None
    if body is not None:
        if isinstance(body, bytes):
            data = body
        elif isinstance(body, str):
            data = body.encode('utf-8')
        else:
            data = json.dumps(body, ensure_ascii=False).encode('utf-8')
            hdrs.setdefault('Content-Type', 'application/json')
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode('utf-8', 'replace')[:600]
        short = url.split('?')[0]
        raise SyncError(f'{method} {short} respondeu {exc.code}: {detail}') from None
    except urllib.error.URLError as exc:
        raise SyncError(f'Sem conexão com {url.split("?")[0]}: {exc.reason}') from None


# ----------------------------------------------------------------------------- valores

def to_number(v):
    if v is None or v == '':
        return None
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v).strip().replace('R$', '').replace('%', '').replace(' ', '').replace(' ', '')
    if not s:
        return None
    if ',' in s and '.' in s:
        s = s.replace('.', '').replace(',', '.') if s.rfind(',') > s.rfind('.') else s.replace(',', '')
    elif ',' in s:
        s = s.replace('.', '').replace(',', '.')
    elif s.count('.') > 1:
        s = s.replace('.', '')
    try:
        return float(s)
    except ValueError:
        return None


def fmt_number(n: float) -> str:
    text = f'{round(n, 2):.2f}'.rstrip('0').rstrip('.')
    return '0' if text in ('-0', '') else text


def to_iso_date(v):
    if v is None or v == '' or isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        # Número de série do Sheets. Antes de 1950 = resultado de fórmula sem data (ex.: 29/01/1900).
        if 18264 <= v < 2958466:
            return (dt.date(1899, 12, 30) + dt.timedelta(days=int(v))).isoformat()
        return None
    s = str(v).strip()
    m = re.match(r'^(\d{4})-(\d{2})-(\d{2})', s)
    if m:
        y, mo, d = map(int, m.groups())
    else:
        m = re.match(r'^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$', s)
        if not m:
            return None
        d, mo, y = map(int, m.groups())
        if y < 100:
            y += 2000
    try:
        return dt.date(y, mo, d).isoformat()
    except ValueError:
        return None


def canon(ftype: str, v) -> str:
    """Forma canônica usada para comparar portal e planilha (independe de formatação)."""
    if v is None:
        return ''
    if ftype in NUMERIC_TYPES:
        n = to_number(v)
        return '' if n is None else fmt_number(n)
    if ftype == 'date':
        iso = to_iso_date(v)
        if iso:
            return iso
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            return ''  # número que não é data válida (fórmula sem dado)
        return str(v).strip()
    if isinstance(v, bool):
        return 'Sim' if v else 'Não'
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).replace('\r\n', '\n').strip()


def db_value(field_id: str, ftype: str, c: str):
    """Valor canônico -> valor a gravar no banco. Retorna (ok, valor)."""
    column = field_id in STANDARD_COLUMNS
    if ftype in NUMERIC_TYPES:
        if c == '':
            return True, (None if column else '')
        n = float(c)
        return True, (int(n) if n.is_integer() else n)
    if ftype == 'date':
        if c == '':
            return True, (None if column else '')
        if re.match(r'^\d{4}-\d{2}-\d{2}$', c):
            return True, c
        return (False, None) if field_id in DATE_COLUMNS else (True, c)
    return True, c


def sheet_value(ftype: str, c: str):
    """Valor canônico -> valor a enviar para a planilha (USER_ENTERED)."""
    if c == '':
        return ''
    if ftype in NUMERIC_TYPES:
        n = float(c)
        return int(n) if n.is_integer() else n
    if ftype == 'date' and re.match(r'^\d{4}-\d{2}-\d{2}$', c):
        return c  # o Sheets interpreta AAAA-MM-DD como data em qualquer localidade
    if re.fullmatch(r'[1-9]\d{0,14}', c):
        return int(c)
    if c[0] in '=+-@' or to_number(c) is not None or to_iso_date(c):
        return "'" + c  # mantém como texto
    return c


def col_letter(index: int) -> str:
    s = ''
    index += 1
    while index:
        index, rem = divmod(index - 1, 26)
        s = chr(65 + rem) + s
    return s


# ----------------------------------------------------------------------------- Google Sheets

class GoogleSheets:
    SCOPE = 'https://www.googleapis.com/auth/spreadsheets'

    def __init__(self, credentials_path: Path, spreadsheet_id: str, info: dict | None = None):
        if info is None:
            try:
                info = json.loads(Path(credentials_path).read_text(encoding='utf-8'))
            except FileNotFoundError:
                raise SyncError(f'Arquivo de credenciais não encontrado: {credentials_path}') from None
        self.email = info['client_email']
        self._key = info['private_key']
        self._token_uri = info.get('token_uri', 'https://oauth2.googleapis.com/token')
        self._token = None
        self._exp = 0
        self.sid = spreadsheet_id

    def _access_token(self) -> str:
        if self._token and time.time() < self._exp - 120:
            return self._token
        try:
            import jwt  # PyJWT (+ cryptography)
        except ImportError:
            raise SyncError('Instale as dependências: python -m pip install pyjwt cryptography') from None
        now = int(time.time())
        assertion = jwt.encode(
            {'iss': self.email, 'scope': self.SCOPE, 'aud': self._token_uri, 'iat': now, 'exp': now + 3600},
            self._key, algorithm='RS256')
        body = urllib.parse.urlencode({
            'grant_type': 'urn:ietf:params:oauth:grant-type:jwt-bearer', 'assertion': assertion})
        resp = http('POST', self._token_uri, {'Content-Type': 'application/x-www-form-urlencoded'}, body)
        self._token = resp['access_token']
        self._exp = now + int(resp.get('expires_in', 3600))
        return self._token

    def _call(self, method, path='', query=None, body=None):
        url = 'https://sheets.googleapis.com/v4/spreadsheets/' + self.sid + path
        if query:
            url += '?' + urllib.parse.urlencode(query, doseq=True)
        return http(method, url, {'Authorization': 'Bearer ' + self._access_token()}, body)

    def sheet_titles(self):
        meta = self._call('GET', '', {'fields': 'sheets(properties(title))'})
        return [s['properties']['title'] for s in meta.get('sheets', [])]

    def title_for_gid(self, gid):
        """Nome da aba cujo sheetId é o gid do link (…/edit#gid=123). None se não existir."""
        meta = self._call('GET', '', {'fields': 'sheets(properties(sheetId,title))'})
        for s in meta.get('sheets', []):
            if str(s['properties'].get('sheetId')) == str(gid):
                return s['properties']['title']
        return None

    def read(self, ranges, render):
        memo_key = (tuple(ranges), render)
        memo = self.__dict__.setdefault('_memo', {})
        if memo_key in memo:
            return memo[memo_key]
        resp = self._call('GET', '/values:batchGet', {
            'ranges': ranges, 'valueRenderOption': render,
            'dateTimeRenderOption': 'SERIAL_NUMBER', 'majorDimension': 'ROWS'})
        memo[memo_key] = [vr.get('values', []) for vr in resp.get('valueRanges', [])]
        return memo[memo_key]

    def write_cells(self, data):
        if data:
            self._call('POST', '/values:batchUpdate', body={'valueInputOption': 'USER_ENTERED', 'data': data})

    def ensure_region_override_column(self, title, header_row):
        """Acrescenta uma coluna auxiliar sem deslocar as colunas existentes."""
        meta = self._call('GET', '', {'fields': 'sheets(properties(sheetId,title,gridProperties(columnCount)))'})
        sheet = next((s['properties'] for s in meta.get('sheets', [])
                      if s['properties'].get('title') == title), None)
        if sheet is None:
            raise SyncError(f'Aba {title} não encontrada para criar a coluna auxiliar.')
        col = sheet['gridProperties']['columnCount']
        self._call('POST', ':batchUpdate', body={'requests': [
            {'appendDimension': {'sheetId': sheet['sheetId'], 'dimension': 'COLUMNS', 'length': 1}},
            {'updateCells': {'start': {'sheetId': sheet['sheetId'], 'rowIndex': header_row,
                                       'columnIndex': col},
                             'rows': [{'values': [{'userEnteredValue':
                                                   {'stringValue': 'SECAP Região manual'}}]}],
                             'fields': 'userEnteredValue'}}]})
        self.__dict__.pop('_memo', None)
        return col

    def append_rows(self, title, rows):
        if rows:
            rng = urllib.parse.quote(f"'{title}'!A1", safe='')
            self._call('POST', f'/values/{rng}:append',
                       {'valueInputOption': 'USER_ENTERED', 'insertDataOption': 'INSERT_ROWS'},
                       {'values': rows})


# ----------------------------------------------------------------------------- Supabase

class Portal:
    def __init__(self, url: str, key: str):
        if not key:
            raise SyncError('Informe service_role_key em data/sheet-sync.json ou na variável SECAP_SERVICE_ROLE_KEY.')
        self.url = url.rstrip('/')
        self.headers = {'apikey': key, 'Authorization': 'Bearer ' + key}

    def project(self, project_id):
        rows = http('GET', f'{self.url}/rest/v1/app_state?id=eq.1&select=body', self.headers)
        projects = (rows[0]['body'] or {}).get('projects', []) if rows else []
        for p in projects:
            if p.get('id') == project_id:
                return p
        raise SyncError(f'Projeto {project_id} não encontrado no portal.')

    def projects(self):
        rows = http('GET', f'{self.url}/rest/v1/app_state?id=eq.1&select=body', self.headers)
        return (rows[0]['body'] or {}).get('projects', []) if rows else []

    def obras(self, project_id):
        out, start = [], 0
        while True:
            hdrs = dict(self.headers, Range=f'{start}-{start + 999}', **{'Range-Unit': 'items'})
            q = urllib.parse.urlencode({'project_id': f'eq.{project_id}', 'select': '*', 'order': 'id'})
            page = http('GET', f'{self.url}/rest/v1/obras?{q}', hdrs) or []
            out.extend(page)
            if len(page) < 1000:
                return out
            start += 1000

    def rpc(self, name, payload):
        return http('POST', f'{self.url}/rest/v1/rpc/{name}', self.headers, payload)

    def apply(self, project_id, updates, inserts, sheet_name):
        return http('POST', f'{self.url}/rest/v1/rpc/secap_sheet_sync_apply', self.headers, {
            'p_project': project_id, 'p_updates': updates, 'p_inserts': inserts, 'p_sheet_name': sheet_name})


# ----------------------------------------------------------------------------- sincronia

# Variáveis de ambiente (Vercel, onde não existe data/) -> chave da configuração.
ENV_CONFIG = {'SHEET_SYNC_PLANILHA_ID': 'planilha_id', 'SHEET_SYNC_ABA': 'aba', 'SHEET_SYNC_PROJETO_ID': 'projeto_id',
              'SECAP_SUPABASE_URL': 'supabase_url'}


def load_base_config() -> dict:
    """Configuração comum (credenciais, banco, intervalo). planilha_id/projeto_id são opcionais."""
    cfg = dict(DEFAULT_CONFIG)
    if CONFIG_FILE.exists():
        cfg.update(json.loads(CONFIG_FILE.read_text(encoding='utf-8')))
    elif not (os.environ.get('SHEET_SYNC_PLANILHA_ID') or os.environ.get('SECAP_SERVICE_ROLE_KEY')):
        raise SyncError(f'Configuração ausente: {CONFIG_FILE}')
    for name, key in ENV_CONFIG.items():
        if os.environ.get(name):
            cfg[key] = os.environ[name].strip()
    cfg['service_role_key'] = cfg.get('service_role_key') or os.environ.get('SECAP_SERVICE_ROLE_KEY', '')
    return cfg


def load_config() -> dict:
    cfg = load_base_config()
    for key in ('planilha_id', 'projeto_id'):
        if not cfg.get(key):
            raise SyncError(f'Preencha "{key}" em {CONFIG_FILE}.')
    if cfg['primeira_sincronia'] not in ('relatorio', 'portal', 'planilha'):
        raise SyncError('"primeira_sincronia" deve ser relatorio, portal ou planilha.')
    if cfg['conflito'] not in ('portal', 'planilha'):
        raise SyncError('"conflito" deve ser portal ou planilha.')
    return cfg


def credentials_from_env():
    """Credencial do Google em GOOGLE_SERVICE_ACCOUNT_JSON (Vercel). None = usa o arquivo local."""
    raw = os.environ.get('GOOGLE_SERVICE_ACCOUNT_JSON')
    if raw is None:
        return None
    text = raw.strip().lstrip('﻿')
    if len(text) >= 2 and text[0] == text[-1] and text[0] in '\'"':
        text = text[1:-1].strip()  # colado entre aspas
    try:
        info = json.loads(text)
    except ValueError:
        start = 'vazia' if not text else f'começa com "{text[:1]}"'
        raise SyncError('GOOGLE_SERVICE_ACCOUNT_JSON não é um JSON válido '
                        f'({start}, {len(text)} caracteres). Cole o conteúdo inteiro de '
                        'data/google-service-account.json, começando em { e terminando em }.') from None
    if not isinstance(info, dict) or not info.get('client_email') or not info.get('private_key'):
        raise SyncError('GOOGLE_SERVICE_ACCOUNT_JSON não tem client_email/private_key: '
                        'confira se é o JSON da conta de serviço.')
    return info


def state_key(cfg) -> str:
    return f"{cfg['planilha_id']}|{cfg['projeto_id']}"


def _db_state_missing(exc) -> bool:
    """True se as funções de estado no banco ainda não foram instaladas (sheet_sync_cloud.sql)."""
    text = str(exc)
    return 'secap_sheet_sync_' in text and ('PGRST202' in text or 'respondeu 404' in text)


def load_state(cfg, portal=None) -> dict:
    empty = {'planilha_id': cfg['planilha_id'], 'projeto_id': cfg['projeto_id'], 'base': None}
    state = None
    if portal is not None:
        try:
            state = portal.rpc('secap_sheet_sync_state_get', {'p_key': state_key(cfg)}) or None
            if state and state.get('base') is not None:
                state['_no_banco'] = True  # marca de memória: não é gravada (save_state recebe outro dict)
        except SyncError as exc:
            if not _db_state_missing(exc):
                raise
    # Banco ainda sem estado (ou sem as funções): usa o arquivo local, se houver.
    if not state and STATE_FILE.exists():
        state = json.loads(STATE_FILE.read_text(encoding='utf-8'))
    # Base de outra planilha/projeto não serve: recomeça como primeira sincronia.
    if state and state.get('planilha_id') == cfg['planilha_id'] and state.get('projeto_id') == cfg['projeto_id']:
        return state
    return empty


def save_state(cfg, portal, payload) -> None:
    """Grava a base no banco (compartilhada com a Vercel) e, quando possível, no arquivo local."""
    saved = False
    if portal is not None:
        try:
            portal.rpc('secap_sheet_sync_state_put', {'p_key': state_key(cfg), 'p_body': payload})
            saved = True
        except SyncError as exc:
            if not _db_state_missing(exc):
                raise
    try:
        write_json(STATE_FILE, payload)
    except OSError:
        if not saved:
            raise


def match_field(header, fields):
    h = norm_header(header)
    if not h:
        return None
    # Nome/ID exato tem prioridade sobre apelidos (ex.: "SITUAÇÃO" é campo próprio, não "Status").
    for f in fields:
        if f['id'] == h or norm_header(f.get('name')) == h:
            return f
    for f in fields:
        if h in SYS_ALIASES.get(f['id'], []):
            return f
    return None


def tab_for(cfg, sheets):
    """Aba a sincronizar: a fixada em "aba"; senão a do gid do link conectado (a aba que estava
    aberta ao copiar o link); senão None (detecção automática). Sem isso, uma cópia da aba com uma
    coluna reconhecida a mais era escolhida no lugar da aba do link."""
    if cfg.get('aba'):
        return cfg['aba']
    gid = cfg.get('gid')
    if not gid:
        return None
    memo = sheets.__dict__.setdefault('_gid_title', {})
    if gid not in memo:
        memo[gid] = sheets.title_for_gid(gid)
    if not memo[gid]:
        raise SyncError(f'A aba do link conectado (gid={gid}) não existe mais na planilha: '
                        'reconecte o projeto com o link da aba certa.')
    return memo[gid]


def detect_layout(sheets, fields, wanted_title, id_field):
    """Escolhe a aba e a linha de cabeçalho com mais colunas reconhecidas."""
    titles = [wanted_title] if wanted_title else sheets.sheet_titles()
    blocks = sheets.read([f"'{t}'!1:15" for t in titles], 'FORMATTED_VALUE')
    best = None
    for title, rows in zip(titles, blocks):
        for r, row in enumerate(rows):
            mapping, used = {}, set()
            for c, header in enumerate(row):
                f = match_field(header, fields)
                if f and f['id'] not in used:
                    mapping[c] = f
                    used.add(f['id'])
            if id_field in used and 'nome' in used and (best is None or len(mapping) > len(best[2])):
                best = (title, r, mapping)
    if not best:
        raise SyncError('Nenhuma aba da planilha tem cabeçalho com as colunas de ID e nome da obra.')
    return best


class Cycle:
    def __init__(self, cfg, sheets=None, portal=None, dry_run=False):
        self.cfg = cfg
        self.sheets = sheets or GoogleSheets(ROOT / cfg['credenciais'], cfg['planilha_id'], credentials_from_env())
        self.portal = portal or Portal(cfg['supabase_url'], cfg['service_role_key'])
        self.dry_run = dry_run
        self.report = {'inicio': dt.datetime.now().isoformat(timespec='seconds'), 'avisos': [], 'conflitos': [],
                       'diferencas_primeira_sincronia': 0, 'planilha_para_portal': 0, 'portal_para_planilha': 0,
                       'obras_criadas_no_portal': 0, 'linhas_criadas_na_planilha': 0,
                       'somente_no_portal': [], 'somente_na_planilha': []}

    def warn(self, msg):
        if len(self.report['avisos']) < 200:
            self.report['avisos'].append(msg)

    def run(self):
        cfg = self.cfg
        project = self.portal.project(cfg['projeto_id'])
        fields = [f for f in project.get('fields', []) if f.get('id')]
        ftype = {f['id']: f.get('type', 'text') for f in fields}
        id_field = cfg['campo_id']
        if id_field not in ftype:
            raise SyncError(f'O projeto não tem o campo de ID "{id_field}".')

        title, header_row, mapping = detect_layout(self.sheets, fields, tab_for(cfg, self.sheets), id_field)
        self.report['aba'] = title
        values = self.sheets.read([f"'{title}'"], 'UNFORMATTED_VALUE')[0]
        formulas = self.sheets.read([f"'{title}'"], 'FORMULA')[0]
        shown = self.sheets.read([f"'{title}'"], 'FORMATTED_VALUE')[0]
        ignored = set(cfg.get('campos_ignorados') or [])
        # Campos calculados pelas fórmulas financeiras do portal: cada lado calcula o seu
        # (o portal pelas fórmulas configuradas, a planilha pelas dela). Sincronizar o resultado
        # faria os dois lados se sobrescreverem a cada ciclo quando as fórmulas forem diferentes.
        ignored |= {str(f.get('target')) for f in (project.get('financeFormulas') or []) if f.get('target')}
        synced = {c: f['id'] for c, f in mapping.items() if f['id'] not in ignored and f['id'] != id_field}
        # Coluna auxiliar fora do mapeamento normal: preserva a fórmula de Região
        # enquanto aceita valores editados no portal.
        headers = values[header_row] if header_row < len(values) else []
        region_override_col = next((c for c, header in enumerate(headers)
                                    if norm_header(header) == 'secapregiaomanual'), None)
        if region_override_col is None and not self.dry_run and 'regiao' in synced.values():
            region_col = next(c for c, fid in synced.items() if fid == 'regiao')
            if any(region_col < len(row) and isinstance(row[region_col], str)
                   and row[region_col].startswith('=') for row in formulas[header_row + 1:]):
                try:
                    region_override_col = self.sheets.ensure_region_override_column(title, header_row)
                except SyncError as exc:
                    self.warn('Não foi possível criar a coluna SECAP Região manual. '
                              'Compartilhe a planilha como Editor com a conta de serviço. ' + str(exc)[:200])
        id_col = next(c for c, f in mapping.items() if f['id'] == id_field)

        # Planilha: chave -> {linha, valores, células com fórmula}
        sheet_rows, dup_sheet = {}, set()
        for r in range(header_row + 1, len(values)):
            row = values[r]
            key = canon('text', row[id_col] if id_col < len(row) else '')
            if not key:
                continue
            if key in sheet_rows:
                dup_sheet.add(key)
                continue
            frow = formulas[r] if r < len(formulas) else []
            srow = shown[r] if r < len(shown) else []

            def cell(c, fid, row=row, srow=srow):
                # Texto: compara como aparece na tela (ex.: "R$ 180.511,00"); número/data: valor bruto.
                src = row if ftype[fid] in NUMERIC_TYPES or ftype[fid] == 'date' else srow
                return src[c] if c < len(src) else ''
            sheet_rows[key] = {
                'row': r,
                'vals': {fid: canon(ftype[fid], cell(c, fid)) for c, fid in synced.items()},
                'formula': {fid for c, fid in synced.items()
                            if c < len(frow) and isinstance(frow[c], str) and frow[c].startswith('=')},
                'formula_expr': {fid: frow[c] for c, fid in synced.items()
                                 if c < len(frow) and isinstance(frow[c], str) and frow[c].startswith('=')},
            }
        # Portal: chave -> obra
        db_rows, dup_db, no_key = {}, set(), 0
        for o in self.portal.obras(cfg['projeto_id']):
            dados = o.get('dados') or {}
            key = canon('text', dados.get(id_field, ''))
            if not key:
                no_key += 1
                continue
            if key in db_rows:
                dup_db.add(key)
                continue
            vals = {fid: canon(ftype[fid], o.get(fid) if fid in STANDARD_COLUMNS else dados.get(fid))
                    for fid in synced.values()}
            db_rows[key] = {'id': o['id'], 'vals': vals}
        for key in sorted(dup_sheet | dup_db):
            self.warn(f'ID {key} repetido ({"planilha" if key in dup_sheet else "portal"}); essa obra não é sincronizada.')
        if no_key:
            self.warn(f'{no_key} obra(s) do portal sem ID não são sincronizadas.')

        state = load_state(cfg, self.portal)
        base = state.get('base')
        first = base is None
        mode = 'relatorio' if self.dry_run else (cfg['primeira_sincronia'] if first else None)
        new_base = {} if first else dict(base)

        updates, inserts, cell_writes, appends = {}, [], [], []
        pending_sheet = {}  # chave -> {fid: valor} confirmados só após gravar na planilha

        for key in sorted(set(sheet_rows) | set(db_rows)):
            if key in dup_sheet or key in dup_db:
                continue
            s, d = sheet_rows.get(key), db_rows.get(key)
            b = None if first else (base.get(key) or None)
            if s and d:
                merged = {}
                for c, fid in synced.items():
                    sv, dv = s['vals'][fid], d['vals'][fid]
                    if sv == dv:
                        merged[fid] = sv
                        continue
                    if first:
                        winner = mode
                        self.report['diferencas_primeira_sincronia'] += 1
                    elif b is None or fid not in b:
                        winner = self.cfg['conflito']
                    elif sv == b[fid]:
                        winner = 'portal'
                    elif dv == b[fid]:
                        winner = 'planilha'
                    else:
                        winner = self.cfg['conflito']
                        self.report['conflitos'].append(
                            {'id': key, 'campo': fid, 'portal': dv, 'planilha': sv, 'venceu': winner})
                    if mode == 'relatorio':
                        diffs = self.report.setdefault('diferencas', [])
                        if len(diffs) < 500:
                            diffs.append({'id': key, 'campo': fid, 'portal': dv[:200], 'planilha': sv[:200]})
                        continue
                    if winner == 'portal' and fid in s['formula']:
                        if fid == 'regiao' and region_override_col is not None:
                            row_num = s['row'] + 1
                            override_ref = f'{col_letter(region_override_col)}{row_num}'
                            formula = s['formula_expr'][fid]
                            marker = f'=IF({override_ref}="__SECAP_VAZIO__";'
                            if not formula.startswith(marker):
                                wrapped = (f'{marker}"";IF({override_ref}<>"";{override_ref};'
                                           f'{formula[1:]}))')
                                cell_writes.append({'range': f"'{title}'!{col_letter(c)}{row_num}",
                                                    'values': [[wrapped]]})
                            cell_writes.append({'range': f"'{title}'!{override_ref}",
                                                'values': [[dv if dv else '__SECAP_VAZIO__']]})
                            pending_sheet.setdefault(key, {})[fid] = dv
                            merged[fid] = b[fid] if b and fid in b else sv
                            self.report['portal_para_planilha'] += 1
                            continue
                        # Sem coluna auxiliar, a fórmula não pode ser substituída.
                        self.warn(f'ID {key} · {fid}: célula com fórmula na planilha; edição do portal preservada, mas não enviada à planilha.')
                        merged[fid] = b[fid] if b and fid in b else sv
                        continue
                    if winner == 'planilha':
                        ok, value = db_value(fid, ftype[fid], sv)
                        if not ok:
                            self.warn(f'ID {key} · {fid}: "{sv}" não é uma data válida; não gravado no portal.')
                            merged[fid] = b[fid] if b and fid in b else dv
                            continue
                        u = updates.setdefault(d['id'], {'id': d['id'], 'columns': {}, 'dados': {}})
                        (u['columns'] if fid in STANDARD_COLUMNS else u['dados'])[fid] = value
                        merged[fid] = sv
                        self.report['planilha_para_portal'] += 1
                    else:
                        cell_writes.append({'range': f"'{title}'!{col_letter(c)}{s['row'] + 1}",
                                            'values': [[sheet_value(ftype[fid], dv)]]})
                        pending_sheet.setdefault(key, {})[fid] = dv
                        merged[fid] = b[fid] if b and fid in b else sv
                        self.report['portal_para_planilha'] += 1
                if mode != 'relatorio':
                    new_base[key] = merged
            elif d:  # só no portal
                if (first and mode != 'portal') or (not first and key in base) or not self.cfg['criar_linhas_do_portal'] \
                        or mode == 'relatorio':
                    self.report['somente_no_portal'].append(key)
                    if mode != 'relatorio':
                        new_base.setdefault(key, {})
                    continue
                row = [''] * (max(list(synced) + [id_col]) + 1)
                row[id_col] = sheet_value('text', key)
                for c, fid in synced.items():
                    row[c] = sheet_value(ftype[fid], d['vals'][fid])
                appends.append(row)
                pending_sheet[key] = dict(d['vals'])
                self.report['linhas_criadas_na_planilha'] += 1
            else:  # só na planilha
                name = s['vals'].get('nome', '')
                if (first and mode != 'planilha') or (not first and key in base) \
                        or not self.cfg['criar_obras_da_planilha'] or mode == 'relatorio' or not name:
                    self.report['somente_na_planilha'].append(key)
                    if mode != 'relatorio':
                        new_base.setdefault(key, {})
                    continue
                item = {'id': str(uuid.uuid4()), 'columns': {}, 'dados': {id_field: key}}
                for fid, sv in s['vals'].items():
                    ok, value = db_value(fid, ftype[fid], sv)
                    if ok:
                        (item['columns'] if fid in STANDARD_COLUMNS else item['dados'])[fid] = value
                item['columns']['nome'] = name
                inserts.append(item)
                new_base[key] = dict(s['vals'])
                self.report['obras_criadas_no_portal'] += 1

        for k in ('somente_no_portal', 'somente_na_planilha'):
            self.report[k + '_total'] = len(self.report[k])
            self.report[k] = self.report[k][:100]

        if mode == 'relatorio':
            self.report['modo'] = 'relatório (nada foi gravado)'
            return self.report

        # Nada a gravar em lado nenhum e base igual: não regrava o estado (economiza banco).
        if not (updates or inserts or cell_writes or appends) and not first and new_base == base \
                and state.get('aba') == title and state.get('_no_banco'):
            self.report['modo'] = 'sincronia (sem mudanças)'
            return self.report

        # 1) portal  2) base parcial  3) planilha  4) base final
        if updates or inserts:
            res = self.portal.apply(cfg['projeto_id'], list(updates.values()), inserts, f'Planilha Google · {title}')
            self.report['resultado_portal'] = res
        if cell_writes or appends:
            save_state(cfg, self.portal, {'planilha_id': cfg['planilha_id'], 'projeto_id': cfg['projeto_id'],
                                          'aba': title, 'base': new_base})
            self.sheets.write_cells(cell_writes)
            self.sheets.append_rows(title, appends)
        for key, vals in pending_sheet.items():
            new_base.setdefault(key, {}).update(vals)
        save_state(cfg, self.portal, {'planilha_id': cfg['planilha_id'], 'projeto_id': cfg['projeto_id'],
                                      'aba': title, 'base': new_base,
                                      'ultima_sincronia': dt.datetime.now().isoformat(timespec='seconds')})
        self.report['modo'] = 'primeira sincronia (' + mode + ' prevalece)' if first else 'sincronia'
        return self.report


# ----------------------------------------------------------------------------- execução contínua

STATUS = {'ativo': False, 'ultima_execucao': None, 'ultimo_erro': None, 'resumo': None}
_lock = threading.Lock()


LOCK_OWNER = ('vercel-' if os.environ.get('VERCEL') else 'local-') + uuid.uuid4().hex[:8]


def quick_check(cfg, cycle):
    """Resumo barato dos dois lados. Planilha: hash dos valores lidos do Google (não gasta o banco).
    Portal: hash calculado no próprio banco (32 caracteres em vez de baixar todas as obras).
    Sem aba fixa (planilhas conectadas pelo portal), o resumo da planilha cobre todas as abas.
    Devolve None quando o banco ainda não tem a função de resumo."""
    title = tab_for(cfg, cycle.sheets) or ''
    try:
        db = cycle.portal.rpc('secap_sheet_sync_fingerprint',
                              {'p_key': state_key(cfg), 'p_project': cfg['projeto_id']}) or {}
    except SyncError as exc:
        if _db_state_missing(exc):
            return None
        raise
    if title:
        values = cycle.sheets.read([f"'{title}'"], 'UNFORMATTED_VALUE')[0]
    else:
        # Leitura no Google (não gasta o banco). Qualquer mudança em qualquer aba faz o ciclo completo.
        titles = cycle.sheets.sheet_titles()
        values = [titles, cycle.sheets.read([f"'{t}'" for t in titles], 'UNFORMATTED_VALUE')] if titles else []
    sheet = hashlib.sha256(json.dumps(values, ensure_ascii=False, default=str).encode('utf-8')).hexdigest()
    portal = db.get('portal') or ''
    unchanged = bool(db.get('hasBase')) and sheet == db.get('storedSheet') and portal == db.get('storedPortal')
    return {'sheet': sheet, 'portal': portal, 'unchanged': unchanged}


def service_account_email():
    """E-mail da conta de serviço (a planilha precisa ser compartilhada com ele como Editor)."""
    try:
        info = credentials_from_env()
        if info is None:
            cfg = load_base_config()
            info = json.loads((ROOT / cfg['credenciais']).read_text(encoding='utf-8'))
        return info.get('client_email') or ''
    except Exception:  # noqa: BLE001 - só informativo
        return ''


def project_configs(base, portal):
    """Uma configuração para cada projeto conectado a uma planilha pelo portal (project.sheetSync)."""
    out = []
    for p in portal.projects():
        link = p.get('sheetSync') or {}
        if not isinstance(link, dict) or not link.get('ativo') or not link.get('planilhaId') or not link.get('campoId'):
            continue
        cfg = dict(base)
        cfg.update(planilha_id=str(link['planilhaId']), projeto_id=str(p.get('id')), aba=str(link.get('aba') or ''),
                   campo_id=str(link['campoId']), primeira_sincronia='portal', _nome=p.get('name') or '')
        gid = re.search(r'[#?&]gid=(\d+)', str(link.get('url') or ''))
        cfg['gid'] = gid.group(1) if gid else ''
        out.append(cfg)
    return out


def all_configs():
    """Planilha fixa de data/sheet-sync.json (se houver) + planilhas conectadas pelo portal."""
    base = load_base_config()
    configs = []
    if base.get('planilha_id') and base.get('projeto_id'):
        configs.append(load_config())
    portal = Portal(base['supabase_url'], base['service_role_key'])
    taken = {c['projeto_id'] for c in configs}
    configs += [c for c in project_configs(base, portal) if c['projeto_id'] not in taken]
    return configs


def run_all():
    """Sincroniza todas as planilhas. Erro em um projeto (ex.: planilha não compartilhada) não para os outros."""
    results = {}
    for cfg in all_configs():
        try:
            rep = run_once(cfg=cfg)
        except Exception as exc:  # noqa: BLE001
            msg = str(exc)
            if '403' in msg or 'PERMISSION_DENIED' in msg:
                msg = ('A planilha não está compartilhada como Editor com a conta de serviço '
                       f'{service_account_email() or "(ver credenciais)"}. ' + msg[:200])
            results[cfg['projeto_id']] = {'nome': cfg.get('_nome', ''), 'erro': msg}
            log(f"[{cfg.get('_nome') or cfg['projeto_id']}] Erro: {msg}")
            continue
        results[cfg['projeto_id']] = {'nome': cfg.get('_nome', ''), 'erro': None, **rep}
        if any(rep.get(k) for k in ('planilha_para_portal', 'portal_para_planilha',
                                    'obras_criadas_no_portal', 'linhas_criadas_na_planilha')) or rep.get('conflitos'):
            try:
                log(f"[{cfg.get('_nome') or cfg['projeto_id']}] {summary(rep)}")
            except Exception:  # noqa: BLE001 - registro nunca derruba a sincronia
                pass
    STATUS['projetos'] = results
    return results


def run_once(dry_run=False, sheets=None, portal=None, cfg=None):
    with _lock:
        cfg = cfg or load_config()
        cycle = Cycle(cfg, sheets, portal, dry_run)
        key, locked = state_key(cfg), False
        if not dry_run:
            # Trava no banco: a Vercel e o portal local nunca sincronizam ao mesmo tempo.
            try:
                locked = bool(cycle.portal.rpc('secap_sheet_sync_lock',
                                               {'p_key': key, 'p_owner': LOCK_OWNER, 'p_seconds': 240}))
                if not locked:
                    return {'modo': 'ignorado: outra sincronia em andamento', 'fim': None, 'avisos': [],
                            'conflitos': [], 'planilha_para_portal': 0, 'portal_para_planilha': 0,
                            'obras_criadas_no_portal': 0, 'linhas_criadas_na_planilha': 0, 'ignorado': True}
            except SyncError as exc:
                if not _db_state_missing(exc):
                    raise
        try:
            report = None
            fp = None if dry_run else quick_check(cfg, cycle)
            if fp and fp.get('unchanged'):
                report = {'modo': 'sem mudanças (conferência rápida)', 'avisos': [], 'conflitos': [],
                          'planilha_para_portal': 0, 'portal_para_planilha': 0, 'obras_criadas_no_portal': 0,
                          'linhas_criadas_na_planilha': 0, 'rapida': True}
                return report
            report = cycle.run()
            if fp and not report.get('modo', '').startswith('relat'):
                # Guarda o resumo lido ANTES do ciclo: se o próprio ciclo alterou algum lado,
                # o próximo faz uma rodada completa (sem mudanças) e o resumo se estabiliza.
                try:
                    cycle.portal.rpc('secap_sheet_sync_fingerprint_put', {
                        'p_key': key, 'p_sheet': fp['sheet'], 'p_portal': fp['portal']})
                except SyncError:
                    pass
        finally:
            if locked:
                try:
                    cycle.portal.rpc('secap_sheet_sync_unlock', {'p_key': key, 'p_owner': LOCK_OWNER})
                except SyncError:
                    pass  # a trava expira sozinha
        report['fim'] = dt.datetime.now().isoformat(timespec='seconds')
        try:
            write_json(REPORT_FILE, report)
        except OSError:
            pass  # na Vercel não há pasta data/ gravável
        return report


def summary(report):
    return (f"{report.get('modo')}: planilha→portal {report['planilha_para_portal']}, "
            f"portal→planilha {report['portal_para_planilha']}, obras novas {report['obras_criadas_no_portal']}, "
            f"linhas novas {report['linhas_criadas_na_planilha']}, conflitos {len(report['conflitos'])}, "
            f"avisos {len(report['avisos'])}")


def _loop():
    delay = None
    while True:
        try:
            cfg = load_base_config()
            delay = max(30, int(cfg.get('intervalo_segundos') or 60))
            if cfg.get('ativo', True):
                results = run_all()
                errors = [r['erro'] for r in results.values() if r.get('erro')]
                STATUS.update(ultima_execucao=dt.datetime.now().isoformat(timespec='seconds'),
                              ultimo_erro='; '.join(errors)[:1000] or None,
                              resumo={pid: {k: v for k, v in r.items() if k in ('nome', 'modo', 'erro')}
                                      for pid, r in results.items()})
        except Exception as exc:  # noqa: BLE001 - a sincronia nunca derruba o portal
            STATUS.update(ultima_execucao=dt.datetime.now().isoformat(timespec='seconds'), ultimo_erro=str(exc))
            log(f'Erro: {exc}')
            delay = min(max(delay or 60, 60) * 2, 900)
        time.sleep(delay or 60)


def start_background():
    """Inicia a sincronia em segundo plano, se data/sheet-sync.json existir."""
    if not CONFIG_FILE.exists():
        return False
    STATUS['ativo'] = True
    threading.Thread(target=_loop, name='sheet-sync', daemon=True).start()
    log('Sincronia com a planilha Google iniciada.')
    return True


if __name__ == '__main__':
    if '--todas' in sys.argv:
        # Todas as planilhas: a fixa (se houver) e as conectadas pelo portal.
        for pid, res in run_all().items():
            print(f"{res.get('nome') or pid}:", res['erro'] if res.get('erro') else summary(res))
        sys.exit(0)
    try:
        rep = run_once(dry_run='--relatorio' in sys.argv)
    except SyncError as err:
        print('Erro:', err)
        sys.exit(1)
    print(summary(rep))
    for a in rep['avisos'][:30]:
        print(' -', a)
    print(f'Relatório completo: {REPORT_FILE}')
