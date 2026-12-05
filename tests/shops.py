# Shops admin: add by hand, edit, payments and renewals, filters, archive / restore / delete,
# admin vs super admin, and shop separation. Run on a fresh local DB.
import json,urllib.request,sys,datetime
import os; B=os.environ.get("ONENODE_BASE","http://127.0.0.1:8787")
def call(p,body=None,tok=None,raw=False):
    req=urllib.request.Request(B+p,data=None if body is None else json.dumps(body).encode(),method="GET" if body is None else "POST",headers={"Content-Type":"application/json",**({"Authorization":"Bearer "+tok} if tok else {})})
    try:
        r=urllib.request.urlopen(req);d=r.read();return r.status,(d.decode() if raw else json.loads(d or b"{}"))
    except urllib.error.HTTPError as e: return e.code,json.loads(e.read() or b"{}")
fails=0
def check(n,c,x=""):
    global fails
    print(("PASS " if c else "FAIL ")+n,"" if c else x); fails+=0 if c else 1
today=(datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(minutes=330)).date()
D=lambda n:(today+datetime.timedelta(days=n)).isoformat()
def shops(q="",tok=None): return call("/api/admin/shops"+("?"+q if q else ""),tok=tok or S)[1]
codes=lambda r:[s["shop_code"] for s in r["shops"]]

S=call("/api/admin/login",{"password":"onenode-admin-dev"})[1]["token"]
call("/api/admin/admins",{"username":"atreya","name":"Atreya","password":"atreya-pass-1","role":"admin"},S)
A=call("/api/admin/login",{"username":"atreya","password":"atreya-pass-1"})[1]["token"]

# ---- add a shop by hand (no website request)
new={"shop_name":"Ganesh Xerox","owner_name":"Ganesh","phone":"9840012345","business_type":"retail","features":["stock","credit","tables"],"plan_years":1,"shop_code":"ganeshxerox"}
check("admin can't add a shop",call("/api/admin/shops",new,A)[0]==403)
check("add needs a phone",call("/api/admin/shops",{**new,"phone":"123"},S)[0]==400)
st,g=call("/api/admin/shops",new,S)
check("super adds a shop and gets a key",st==200 and g["licence_key"].startswith("ONE-") and g["fee"]==g["quote"]["total"]==1150 and g["licence_start"]==D(0),g)
check("features limited to the business type","tables" not in g["features"] and {"billing","stock","credit"}<=set(g["features"]),g.get("features"))
check("same shop code refused",call("/api/admin/shops",new,S)[0]==400)
st,a=call("/api/app/activate",{"key":g["licence_key"]}); check("hand-added key activates the app",st==200 and a["profile"]["shop_name"]=="Ganesh Xerox" and a["needs_owner"],a)
G=call("/api/app/setup-owner",{"key":g["licence_key"],"username":"ganesh","password":"ganesh123"})[1]["token"]
st,tr=call("/api/admin/shops",{"shop_name":"Try Cafe","owner_name":"T","phone":"9000000001","business_type":"cafe","plan":"trial","trial_days":7},S)
check("trial shop: 7 days, no fee",st==200 and tr["fee"]==0 and tr["plan"]=="trial" and tr["licence_end"]==D(6),tr)
st,ev=call("/api/admin/shops",{"shop_name":"=HYPERLINK(\"x\")","owner_name":"E","phone":"9000000002","business_type":"service","fee":500,"licence_start":D(-365),"licence_end":D(-3)},S)
check("super sets a special fee and dates",st==200 and ev["fee"]==500 and ev["licence_end"]==D(-3),ev)
# a shop from a website request, approved by Atreya
rid=call("/api/public/request",{"business_type":"cafe","features":["tables"],"plan_years":1,"owner_name":"Ramya","shop_name":"Star Lounge","phone":"9876543210"})[1]["request_id"]
st,sl=call(f"/api/admin/requests/{rid}/approve",{"shop_code":"starlounge"},A); check("approval still works",st==200)
L=call("/api/app/setup-owner",{"key":sl["licence_key"],"username":"ramya","password":"star123"})[1]["token"]
sid=call("/api/app/items",{"name":"Tea","price":20},L)[1]["id"]; call("/api/app/bills",{"lines":[{"item_id":sid,"qty":1}],"pay_mode":"cash"},L)
gid=call("/api/app/items",{"name":"A4 copy","price":2},G)[1]["id"]; call("/api/app/bills",{"lines":[{"item_id":gid,"qty":10}],"pay_mode":"upi"},G)

# ---- edit
check("admin edits contact details",call("/api/admin/tenants/ganeshxerox/edit",{"owner_name":"Ganesh K","phone":"98400 99999","notes":"Pays by GPay"},A)==(200,{"changed":["owner_name","phone","notes"]}))
check("admin can't change the sector",call("/api/admin/tenants/ganeshxerox/edit",{"business_type":"cafe"},A)[0]==403)
check("admin can't change the plan",call("/api/admin/tenants/ganeshxerox/edit",{"plan":"3 yr"},A)[0]==403)
check("empty email/address resent is not a change",call("/api/admin/tenants/starlounge/edit",{"email":"","address":""},A)==(200,{"changed":[]}))
check("admin may resend the same sector",call("/api/admin/tenants/ganeshxerox/edit",{"business_type":"retail","shop_name":"Ganesh Xerox"},A)==(200,{"changed":[]}))
check("edit refuses empty name",call("/api/admin/tenants/ganeshxerox/edit",{"shop_name":" "},S)[0]==400)
st,e=call("/api/admin/tenants/starlounge/edit",{"business_type":"takeaway","plan":"Special"},S)
d=call("/api/admin/tenants/starlounge",tok=S)[1]["shop"]
check("super changes sector; features trimmed",st==200 and d["business_type"]=="takeaway" and d["plan"]=="Special" and "tables" not in d["features"],d)
call("/api/admin/tenants/starlounge/edit",{"business_type":"cafe","plan":""},S)

# ---- payments and renewal
fee=call("/api/admin/tenants/ganeshxerox",tok=A)[1]["shop"]["fee"]
check("bad mode refused",call("/api/admin/tenants/ganeshxerox/payments",{"amount":500,"mode":"cheque"},A)[0]==400)
check("zero amount refused",call("/api/admin/tenants/ganeshxerox/payments",{"amount":0,"mode":"cash"},A)[0]==400)
check("future date refused",call("/api/admin/tenants/ganeshxerox/payments",{"amount":5,"mode":"cash","paid_on":D(3)},A)[0]==400)
st,p=call("/api/admin/tenants/ganeshxerox/payments",{"amount":500,"mode":"upi","reference":"UPI-4411","note":"part payment"},A)
check("admin records a part payment",st==200 and p["total_paid"]==500 and p["balance"]==fee-500 and p["fee"]==fee,p)
check("unpaid filter shows it","ganeshxerox" in codes(shops("unpaid=1")))
st,p=call("/api/admin/tenants/ganeshxerox/payments",{"amount":fee-500,"mode":"cash","paid_on":D(-1)},A)
check("paid in full",p["balance"]==0 and "ganeshxerox" not in codes(shops("unpaid=1")),p)
old_end=g["licence_end"]
check("admin can't set an exact end date",call("/api/admin/tenants/ganeshxerox/payments",{"amount":1200,"mode":"upi","licence_end":D(900)},A)[0]==403)
st,p=call("/api/admin/tenants/ganeshxerox/payments",{"amount":1200,"mode":"bank","reference":"UTR123","extend_years":1},A)
want=(datetime.date.fromisoformat(old_end)+datetime.timedelta(days=1)).replace(year=datetime.date.fromisoformat(old_end).year+1)-datetime.timedelta(days=1)
check("payment renews by a year; renewal added to fee",st==200 and p["licence_end"]==want.isoformat() and p["fee"]==fee+1200 and p["balance"]==0,p)
st,det=call("/api/admin/tenants/ganeshxerox",tok=A); pays=det["payments"]
check("detail: payment history, renewal date, key last 4",st==200 and len(pays)==3 and pays[0]["mode"]=="bank" and pays[0]["period_to"]==want.isoformat() and pays[0]["created_by"]=="Atreya"
      and det["shop"]["renewal_date"]==want.isoformat() and det["shop"]["key_last4"]==g["licence_key"][-4:] and det["shop"]["total_paid"]==fee+1200
      and det["shop"]["last_payment"]["amount"]==1200 and len(det["devices"])==1 and any(f["id"]=="stock" and f["on"] for f in det["available_features"]),det)
check("detail never shows the full key",g["licence_key"] not in json.dumps(det))
st,p=call("/api/admin/tenants/ganeshxerox/payments",{"amount":100,"mode":"card","licence_end":D(800)},S)
check("super sets an exact end date with a payment",st==200 and p["licence_end"]==D(800),p)
rep=call("/api/admin/tenants/ganeshxerox/report",tok=A)[1]
check("shop report includes the account",rep["account"]["renewal_date"]==D(800) and len(rep["account"]["payments"])==4,rep.get("account"))

# ---- filters, search, pagination, CSV
call("/api/admin/tenants/starlounge/extend",{"licence_end":D(5)},S)
r=shops(); check("all = live shops",r["total"]==4 and r["counts"]["all"]==4,r["counts"])
r=shops("expiring_days=7"); check("expiring within 7 days",set(codes(r))=={"starlounge","trycafe"},codes(r))
r=shops("expiring_days=month"); check("expiring this month",("starlounge" in codes(r))==(D(5)[:7]==D(0)[:7]) and r["counts"]["expiring_month"]==r["total"],r)
r=shops("overdue=1"); check("overdue (renewal date past)",codes(r)==["hyperlinkx"] and r["counts"]["overdue"]==1,codes(r))
r=shops("status=trial"); check("trial filter",codes(r)==["trycafe"])
r=shops("status=expired"); check("status filter",codes(r)==["hyperlinkx"])
r=shops("unpaid=1"); check("unpaid filter (fee not fully paid)",set(codes(r))=={"starlounge","hyperlinkx"},codes(r))
r=shops("sector=retail"); check("sector filter",codes(r)==["ganeshxerox"])
r=shops("q=99999"); check("search by phone",codes(r)==["ganeshxerox"])
r=shops("q=lounge"); check("search by name",codes(r)==["starlounge"])
r=shops("sort=renewal&per_page=2&page=2"); check("pagination",r["pages"]==2 and r["page"]==2 and len(r["shops"])==2 and r["total"]==4,r)
check("rows carry list columns",all(k in r["shops"][0] for k in ["plan","key_last4","status_key","renewal_date","last_payment","total_paid","business_type"]))
st,csv=call("/api/admin/shops?format=csv&sector=retail",tok=A,raw=True)
check("CSV export of the filtered table",st==200 and "Ganesh Xerox" in csv and "Star Lounge" not in csv and "Renewal date" in csv)
st,csv=call("/api/admin/shops?format=csv",tok=A,raw=True); check("CSV guards against formulas","'=HYPERLINK" in csv)

# ---- archive / restore / delete
check("admin can't archive",call("/api/admin/tenants/ganeshxerox/archive",{},A)[0]==403)
check("delete refused while not archived",call("/api/admin/tenants/ganeshxerox/delete",{"confirm_name":"Ganesh Xerox"},S)[0]==400)
check("archive",call("/api/admin/tenants/ganeshxerox/archive",{"reason":"closed the shop"},S)[0]==200)
check("archive twice refused",call("/api/admin/tenants/ganeshxerox/archive",{},S)[0]==400)
check("archived shop's devices are signed out",call("/api/app/boot",tok=G)[0]==401)
check("archived shop's key is refused",call("/api/app/activate",{"key":g["licence_key"]})[0]==403)
check("archived shop can't sign in",call("/api/app/login",{"shop_code":"ganeshxerox","username":"ganesh","password":"ganesh123"})[0]==403)
check("archived shop hidden from the list","ganeshxerox" not in codes(shops()) and shops()["counts"]["archived"]==1)
check("archived filter",codes(shops("status=archived"))==["ganeshxerox"])
check("no payments on an archived shop",call("/api/admin/tenants/ganeshxerox/payments",{"amount":5,"mode":"cash"},S)[0]==400)
check("no renewals on an archived shop",call("/api/admin/tenants/ganeshxerox/extend",{"years":1},S)[0]==400)
check("admin can't delete",call("/api/admin/tenants/ganeshxerox/delete",{"confirm_name":"Ganesh Xerox"},A)[0]==403)
check("delete refused with the wrong name",call("/api/admin/tenants/ganeshxerox/delete",{"confirm_name":"Ganesh"},S)[0]==400)
check("delete refused with no name",call("/api/admin/tenants/ganeshxerox/delete",{},S)[0]==400)
check("admin can't restore",call("/api/admin/tenants/ganeshxerox/restore",{},A)[0]==403)
check("restore",call("/api/admin/tenants/ganeshxerox/restore",{},S)[0]==200)
st,l=call("/api/app/login",{"shop_code":"ganeshxerox","username":"ganesh","password":"ganesh123"}); G=l.get("token")
check("restored shop works again, data kept",st==200 and call("/api/app/bills",tok=G)[1]["bills"][0]["total"]==20 and call("/api/app/bills",{"lines":[{"item_id":gid,"qty":1}],"pay_mode":"cash"},G)[0]==200)
check("restore twice refused",call("/api/admin/tenants/ganeshxerox/restore",{},S)[0]==400)
call("/api/admin/tenants/ganeshxerox/archive",{},S)
st,dl=call("/api/admin/tenants/ganeshxerox/delete",{"confirm_name":"  ganesh xerox "},S); check("permanent delete of an archived shop",st==200 and dl["deleted"]=="ganeshxerox",dl)
check("deleted shop is gone",call("/api/admin/tenants/ganeshxerox",tok=S)[0]==404 and "ganeshxerox" not in codes(shops("status=archived")))
check("its payments are gone",call("/api/admin/tenants/ganeshxerox/payments",tok=S)[0]==404)

# ---- tenant isolation
check("shop session can't use the shops admin",call("/api/admin/shops",tok=L)[0]==401 and call("/api/admin/tenants/starlounge/payments",{"amount":1,"mode":"cash"},L)[0]==401)
call("/api/admin/tenants/starlounge/payments",{"amount":300,"mode":"upi"},S)
check("payments stay with their shop",[x["amount"] for x in call("/api/admin/tenants/starlounge/payments",tok=S)[1]["payments"]]==[300] and call("/api/admin/tenants/trycafe/payments",tok=S)[1]["payments"]==[])
st,b=call("/api/app/bills",tok=L); check("other shop untouched by the delete",st==200 and len(b["bills"])==1 and b["bills"][0]["total"]==20 and call("/api/app/bills",{"lines":[{"item_id":sid,"qty":1}],"pay_mode":"cash"},L)[0]==200)
check("app never sees One Node payments","tenant_payments" not in json.dumps(call("/api/app/boot",tok=L)[1]) and "total_paid" not in json.dumps(call("/api/app/boot",tok=L)[1]))
check("website requests of other shops untouched",[r for r in call("/api/admin/requests",tok=S)[1]["requests"] if r["id"]==rid][0]["tenant_id"]=="starlounge")

# ---- activity log
acts=[l["action"] for l in call("/api/admin/log",tok=S)[1]["log"]]
check("everything is in the activity log",{"add shop","edit shop","record payment","archive shop","restore shop","delete shop for ever","download shops CSV"}<=set(acts),acts)
dlog=[l for l in call("/api/admin/log",tok=S)[1]["log"] if l["action"]=="delete shop for ever"][0]
check("delete log keeps a summary",dlog["target"]=="ganeshxerox" and "2 bills" in dlog["detail"] and "4 payment(s)" in dlog["detail"],dlog)
o=call("/api/admin/overview",tok=A)[1]; check("overview leaves archived shops out of counts",o["shops"]["total"]==3 and o["payments"]["archived"]==0,o["shops"])
print("\n%d failed"%fails); sys.exit(1 if fails else 0)
