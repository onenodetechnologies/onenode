# Expenses, multi-day reports and the bigger feature catalog.
import json,urllib.request,sys
import os; B=os.environ.get("ONENODE_BASE","http://127.0.0.1:8787")
def call(p,body=None,tok=None):
    req=urllib.request.Request(B+p,data=None if body is None else json.dumps(body).encode(),method="GET" if body is None else "POST",headers={"Content-Type":"application/json",**({"Authorization":"Bearer "+tok} if tok else {})})
    try: r=urllib.request.urlopen(req);return r.status,json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e: return e.code,json.loads(e.read() or b"{}")
fails=0
def check(n,c,x=""):
    global fails
    print(("PASS " if c else "FAIL ")+n,"" if c else x); fails+=0 if c else 1
cat=call("/api/public/catalog")[1]["types"]
check("cafe offers stock, credit, expenses, order link",{"stock","credit","expenses","order_link"}<={f[0] for f in cat["cafe"]["features"]})
check("every feature has a description",all(len(f)==4 and f[3] for t in cat.values() for f in t["features"]))
A=call("/api/admin/login",{"password":"onenode-admin-dev"})[1]["token"]
rid=call("/api/public/request",{"business_type":"cafe","features":["expenses","stock","staff"],"plan_years":1,"owner_name":"O","shop_name":"Rep Cafe","phone":"9876543210"})[1]
check("expenses priced",any(l["id"]=="expenses" and l["per_year"]==100 for l in rid["quote"]["lines"]),rid)
k=call(f"/api/admin/requests/{rid['request_id']}/approve",{"shop_code":"repcafe"},A)[1]["licence_key"]
S=call("/api/app/setup-owner",{"key":k,"username":"owner","password":"owner123"})[1]["token"]
it=call("/api/app/items",{"name":"Tea","price":20},S)[1]["id"]
for _ in range(3): call("/api/app/bills",{"lines":[{"item_id":it,"qty":5}],"pay_mode":"cash"},S)
check("add expense",call("/api/app/expenses",{"amount":120,"category":"Milk","mode":"cash"},S)[0]==200)
call("/api/app/expenses",{"amount":80,"category":"Gas","mode":"upi"},S)
check("zero expense refused",call("/api/app/expenses",{"amount":0},S)[0]==400)
e=call("/api/app/expenses",tok=S)[1]; check("expense list",e["total"]==200 and e["categories"][:2]!=[] ,e)
d=call("/api/app/day-report",tok=S)[1]["report"]; check("drawer minus cash expenses",d["cash"]==300 and d["expenses"]==200 and d["cash_in_hand"]==180,d)
r=call("/api/app/report?days=7",tok=S)[1]; check("7 day report",r["sales"]==300 and r["bills"]==3 and r["expenses"]==200 and r["left"]==100 and len(r["series"])==7 and r["top"][0]["name"]=="Tea",r)
check("hours present",sum(h["bills"] for h in r["hours"])==3)
call("/api/app/staff",{"username":"cash1","password":"cash123"},S); C=call("/api/app/login",{"shop_code":"repcafe","username":"cash1","password":"cash123"})[1]["token"]
check("cashier can't see reports",call("/api/app/report",tok=C)[0]==403)
check("cashier big expense blocked",call("/api/app/expenses",{"amount":9000},C)[0]==403)
eid=e["expenses"][0]["id"]
check("cashier can't delete expense",call(f"/api/app/expenses/{eid}/delete",{},C)[0]==403)
check("owner deletes",call(f"/api/app/expenses/{eid}/delete",{},S)[0]==200)
print("\n%d failed"%fails); sys.exit(1 if fails else 0)
