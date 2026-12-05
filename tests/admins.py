# Super admin vs admin, reports per shop, key lookup, activity log.
import json,urllib.request,sys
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
st,r=call("/api/admin/login",{"password":"onenode-admin-dev"}); S=r["token"]; check("master password = super",r["role"]=="super")
check("wrong master",call("/api/admin/login",{"password":"nope"})[0]==401)
check("short admin password refused",call("/api/admin/admins",{"username":"atreya","name":"Atreya","password":"short"},S)[0]==400)
check("add Atreya as admin",call("/api/admin/admins",{"username":"atreya","name":"Atreya","password":"atreya-pass-1","role":"admin"},S)[0]==200)
st,r=call("/api/admin/login",{"username":"Atreya","password":"atreya-pass-1"}); A=r.get("token"); check("Atreya signs in as admin",st==200 and r["role"]=="admin",r)
check("Atreya can't use master trick",call("/api/admin/login",{"username":"atreya","password":"onenode-admin-dev"})[0]==401)
check("me",call("/api/admin/me",tok=A)[1]["me"]["role"]=="admin")
rid=call("/api/public/request",{"business_type":"cafe","features":["tables","staff"],"plan_years":1,"owner_name":"O","shop_name":"Role Cafe","phone":"9876543210"})[1]["request_id"]
rid2=call("/api/public/request",{"business_type":"retail","features":["stock"],"plan_years":2,"owner_name":"P","shop_name":"Role Store","phone":"9876543211"})[1]["request_id"]
check("admin can't set a special fee",call(f"/api/admin/requests/{rid}/approve",{"shop_code":"rolecafe","fee":1},A)[0]==403)
st,k=call(f"/api/admin/requests/{rid}/approve",{"shop_code":"rolecafe"},A); check("admin approves at quoted price",st==200 and k["fee"]==k["quote"]["total"],k)
st,k2=call(f"/api/admin/requests/{rid2}/approve",{"shop_code":"rolestore","fee":999},S); check("super sets special fee",k2.get("fee")==999,k2)
for act in ["extend","features","new-key","logout-devices"]:
    check(f"admin blocked: {act}",call(f"/api/admin/tenants/rolecafe/{act}",{"years":1,"features":[]},A)[0]==403)
check("admin can't see key",call("/api/admin/tenants/rolecafe/key",tok=A)[0]==403)
check("admin can't change prices",call("/api/admin/prices",{"prices":{"base:cafe":1}},A)[0]==403)
check("admin can't see team",call("/api/admin/admins",tok=A)[0]==403)
check("admin can't see log",call("/api/admin/log",tok=A)[0]==403)
check("admin can pause",call("/api/admin/tenants/rolecafe/pause",{"reason":"payment"},A)[0]==200)
check("admin can resume",call("/api/admin/tenants/rolecafe/resume",{},A)[0]==200)
check("admin can write notes",call("/api/admin/tenants/rolecafe/notes",{"notes":"Called, pays Monday"},A)[0]==200)
st,kk=call("/api/admin/tenants/rolecafe/key",tok=S); check("super sees the key again",st==200 and kk["licence_key"]==k["licence_key"],kk)
st,nk=call("/api/admin/tenants/rolecafe/new-key",{},S); st2,kk2=call("/api/admin/tenants/rolecafe/key",tok=S); check("new key is saved too",kk2["licence_key"]==nk["licence_key"])
# shop uses the app
tok=call("/api/app/setup-owner",{"key":nk["licence_key"],"username":"owner","password":"owner123"})[1]["token"]
it=call("/api/app/items",{"name":"Tea","price":20},tok)[1]["id"]
for _ in range(3): call("/api/app/bills",{"lines":[{"item_id":it,"qty":2}],"pay_mode":"upi"},tok)
st,rep=call("/api/admin/tenants/rolecafe/report",tok=A); u=rep.get("usage",{})
check("shop report for admin",st==200 and u["bills_30d"]==3 and u["sales_30d"]==120 and u["counts"]["items"]==1 and rep["shop"]["notes"]=="Called, pays Monday" and len(rep["users"])==1,rep)
check("report history shows pause",any(h["action"]=="pause shop" and h["admin"]=="Atreya" for h in rep["history"]))
st,o=call("/api/admin/overview",tok=A); check("overview",st==200 and o["shops"]["total"]==2 and o["fees"]["total"]==k["fee"]+999 and o["today_all"]["bills"]==3,o)
check("overview flags shop not set up",any(a["kind"]=="not_started" and a["shop"]=="rolestore" for a in o["attention"]))
st,csv=call("/api/admin/export.csv",tok=A,raw=True); check("csv export",st==200 and "rolecafe" in csv and "Role Store" in csv)
st,lg=call("/api/admin/log",tok=S); acts=[l["action"] for l in lg["log"]]
check("activity log",{"approve request","view licence key","make new licence key","pause shop","edit notes","add admin login"}<=set(acts),acts)
check("super extends with renewal fee",call("/api/admin/tenants/rolestore/extend",{"years":1,"add_fee":500},S)[0]==200 and [t for t in call("/api/admin/tenants",tok=S)[1]["tenants"] if t["shop_code"]=="rolestore"][0]["fee"]==1499)
aid=[a for a in call("/api/admin/admins",tok=S)[1]["admins"] if a["username"]=="atreya"][0]["id"]
check("turn Atreya off",call("/api/admin/admins",{"id":aid,"name":"Atreya","role":"admin","active":False},S)[0]==200)
check("Atreya's session ends",call("/api/admin/me",tok=A)[0]==401)
check("Atreya can't sign in",call("/api/admin/login",{"username":"atreya","password":"atreya-pass-1"})[0]==401)
print("\n%d failed"%fails); sys.exit(1 if fails else 0)
