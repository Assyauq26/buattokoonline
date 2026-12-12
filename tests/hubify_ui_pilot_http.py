"""Explicit post-deploy read-only HTTP/DB smoke; never invokes a browser."""
import argparse,json,re,subprocess,urllib.parse,urllib.request
from html.parser import HTMLParser
from pathlib import Path

class Page(HTMLParser):
    def __init__(self):super().__init__();self.links=[];self.styles=[];self.active=[];self.dark=False;self.product=False;self.adaptive=False;self.empty_text=[]
    def handle_starttag(self,tag,attrs):
        a=dict(attrs);classes=a.get('class','').split()
        if tag=='a':
            self.links.append(a.get('href',''))
            if 'dj-nav-link' in classes and a.get('aria-current')=='page':self.active.append(a['href'])
        if tag=='link' and a.get('rel')=='stylesheet':self.styles.append(a.get('href',''))
        if 'storefront-root' in classes and 'dark-jeans' in classes:self.dark=True
        if a.get('data-product-page')=='true':self.product=True
        if a.get('data-testid')=='product-gallery' and a.get('data-adaptive')=='true':self.adaptive=True
    def handle_data(self,data):
        if data.strip():self.empty_text.append(data.strip())

def get(path):
    with urllib.request.urlopen('https://hubify.web.id'+path,timeout=30) as response:
        assert response.status==200;raw=response.read().decode();final=response.url
    page=Page();page.feed(raw);return page,final
def sql(query):
    return json.loads(subprocess.check_output(['docker','exec','single-store-db-1','psql','-U','postgres','-d','store','-Atc',query],text=True))

def main(expected):
    info=json.loads(subprocess.check_output(['docker','inspect','single-store-app-1'],text=True))[0]
    env=dict(item.split('=',1) for item in info['Config']['Env'] if '=' in item)
    assert env['STORE_BUILD_SHA']==expected and env['STORE_INSTALLED_VERSION']=='1.9.3'
    assert json.loads(Path('/etc/single-store/version.json').read_text())['source_sha']==expected
    rows={kind:sql('SELECT coalesce(json_agg(row_to_json(t)),\'[]\') FROM (SELECT slug FROM "'+table+'" ORDER BY slug) t;') for kind,table in [('category','Category'),('brand','Brand')]}
    results=[]
    for path,owner in [('/','/'),('/shop','/shop'),('/category','/category'),('/brand','/brand'),('/shop?flash=1','/shop?flash=1')]:
        page,_=get(path)
        if page.dark:assert page.active==[owner],('navigation',path,page.active)
        if path in ['/category','/brand']:
            kind=path[1:]
            for item in rows[kind]:assert '/'+kind+'/'+urllib.parse.quote(item['slug'],safe='') in page.links
            if not rows[kind]:assert 'Belum ada '+kind.replace('category','kategori') in ' '.join(page.empty_text)
        results.append(dict(path=path,status=200,darkJeans=page.dark,active=page.active))
    for kind,items in rows.items():
        if items:
            path='/'+kind+'/'+urllib.parse.quote(items[0]['slug'],safe='');page,_=get(path)
            if page.dark:assert page.active==['/'+kind]
            results.append(dict(path=path,status=200,active=page.active))
    products=sql('SELECT coalesce(json_agg(row_to_json(t)),\'[]\') FROM (SELECT slug FROM "Product" WHERE status=\'PUBLISHED\' ORDER BY slug LIMIT 1) t;')
    if products:
        path='/product/'+urllib.parse.quote(products[0]['slug'],safe='');page,_=get(path)
        if page.dark:assert page.product and page.adaptive
        styles=''.join(urllib.request.urlopen('https://hubify.web.id'+p,timeout=20).read().decode() for p in page.styles if p.startswith('/'))
        assert 'data-adaptive' in styles and 'aspect-ratio' in styles
        results.append(dict(path=path,status=200,productHeaderOwnership=page.product,adaptiveGallery=page.adaptive))
    wishlist,_=get('/wishlist')
    assert '/login?redirectTo=/wishlist' in wishlist.links
    assert 'Masuk untuk melihat wishlist' in ' '.join(wishlist.empty_text)
    with urllib.request.urlopen('https://buattokosendiri.web.id/api/platform/health',timeout=15) as response:assert json.load(response)['ok']
    logs=subprocess.check_output(['docker','logs','single-store-app-1'],stderr=subprocess.STDOUT,text=True)
    errors=re.findall(r'(?:TypeError|ReferenceError|PrismaClientInitializationError|PrismaClientKnownRequestError|UnhandledPromiseRejection)',logs)
    assert not errors,'application error names found; review private logs'
    result=dict(sha=expected,readOnly=True,browserUsed=False,databaseMigrationsExecuted=False,platformHealthy=True,wishlistAnonymousLoginGate=True,runtimeErrorNames=errors,categories=len(rows['category']),brands=len(rows['brand']),routes=results,visualLayoutVerified=False)
    Path('/var/backups/btos-legacy-recovery/hubify-ui-http-proof.json').write_text(json.dumps(result,indent=2));print(json.dumps(result,indent=2))

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--sha',required=True);main(parser.parse_args().sha)
