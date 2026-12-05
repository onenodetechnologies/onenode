# Stage 2: tables, running bills, kitchen, QR orders, edits, cancel, day close. Run on a fresh local DB.
import json,urllib.request,sys
import os; B=os.environ.get("ONENODE_BASE","http://127.0.0.1:8787")
def call(p,body=None,tok=None,raw=False):
    req=urllib.request.Request(B+p,data=None if body is None else json.dumps(body).encode(),method="GET" if body is None else "POST",headers={"Content-Type":"application/json",**({"Authorization":"Bearer "+tok} if tok else {})})
    try:
        r=urllib.request.urlopen(req); d=r.read()
        return r.status,(d.decode() if raw else json.loads(d or b"{}"))
    except urllib.error.HTTPError as e: return e.code,json.loads(e.read() or b"{}")
fails=0
def check(name,cond,extra=""):
    global fails
    print(("PASS " if cond else "FAIL ")+name,extra if not cond else "")
    if not cond: fails+=1
A=call("/api/admin/login",{"password":"onenode-admin-dev"})[1]["token"]
def shop(code,feats,typ="cafe"):
    rid=call("/api/public/request",{"business_type":typ,"features":feats,"plan_years":1,"owner_name":"Owner "+code,"shop_name":code.title(),"phone":"9876543210"})[1]["request_id"]
    k=call(f"/api/admin/requests/{rid}/approve",{"shop_code":code},A)[1]["licence_key"]
    return call("/api/app/setup-owner",{"key":k,"username":"owner","password":"owner123"})[1]["token"]
S=shop("cafeone",["tables","parcel","kitchen","qr_menu","staff"])
P=shop("plainone",[],"retail")  # no tables / kitchen / qr (cafés now include KOT + QR)
for n,p in [("Rose Milk",50),("Filter Coffee",25),("Veg Puff",30)]: call("/api/app/items",{"name":n,"price":p,"category":"Menu"},S)
I={x["name"]:x["id"] for x in call("/api/app/boot",tok=S)[1]["items"]}
call("/api/app/items",{"name":"Tea","price":15},P)

check("plain shop can't add tables",call("/api/app/tables",{"count":5},P)[0]==403)
check("quick add 6 tables",call("/api/app/tables",{"count":6},S)[1].get("added")==6)
check("quick add again skips",call("/api/app/tables",{"count":6},S)[1].get("added")==0)
T=call("/api/app/tables",tok=S)[1]["tables"]; t1,t2,t6=T[0],T[1],T[5]
check("owner sees qr token",bool(t1.get("qr_token")))
st,r=call(f"/api/app/tables/{t1['id']}/add",{"lines":[{"item_id":I["Rose Milk"],"qty":2},{"item_id":I["Veg Puff"],"qty":1,"note":"less spicy"}]},S)
check("add to table opens bill",st==200 and r["bill"]["status"]=="open" and r["bill"]["subtotal"]==130,r)
bill=r["bill"]
r=call(f"/api/app/tables/{t1['id']}/add",{"lines":[{"item_id":I["Filter Coffee"],"qty":1}]},S)[1]
check("second round goes to same bill",r["bill"]["id"]==bill["id"] and r["bill"]["subtotal"]==155)
check("table shows open bill",[x for x in call("/api/app/tables",tok=S)[1]["tables"] if x["id"]==t1["id"]][0]["open"]["total"]==155)
k=call("/api/app/kitchen",tok=S)[1]["tickets"]
check("kitchen has the items",sum(len(x["lines"]) for x in k)==3 and any(l["note"]=="less spicy" for x in k for l in x["lines"]),k)
check("plain shop has no kitchen",call("/api/app/kitchen",tok=P)[0]==403)
call("/api/app/kitchen/ready",{"line_ids":[l["id"] for x in k for l in x["lines"]]},S)
check("ready clears kitchen",call("/api/app/kitchen",tok=S)[1]["tickets"]==[])
check("can't delete busy table",call(f"/api/app/tables/{t1['id']}/delete",{},S)[0]==400)
check("can't open running bill's table twice (move to busy)",call(f"/api/app/bills/{bill['id']}/move",{"table_id":t1["id"]},S)[0]==400)
check("move bill to table 6",call(f"/api/app/bills/{bill['id']}/move",{"table_id":t6["id"]},S)[0]==200)
b=call(f"/api/app/bills/{bill['id']}",tok=S)[1]["bill"]; check("bill now on table 6",b["table_id"]==t6["id"] and b["table_label"]==t6["label"])
# cashier
call("/api/app/staff",{"username":"cash1","password":"cash123"},S)
C=call("/api/app/login",{"shop_code":"cafeone","username":"cash1","password":"cash123"})[1]["token"]
check("cashier can't see qr tokens",not call("/api/app/tables",tok=C)[1]["tables"][0].get("qr_token"))
puff=[l for l in b["lines"] if l["name"]=="Veg Puff"][0]
check("cashier can't remove kitchen item without owner",call(f"/api/app/bills/{bill['id']}/lines/{puff['id']}/remove",{},C)[0]==403)
st,r=call(f"/api/app/bills/{bill['id']}/lines/{puff['id']}/remove",{"owner_password":"owner123"},C)
check("remove with owner password",st==200 and r["bill"]["subtotal"]==125,r)
check("cashier discount >10% blocked",call(f"/api/app/bills/{bill['id']}/pay",{"pay_mode":"upi","discount":30},C)[0]==403)
st,r=call(f"/api/app/bills/{bill['id']}/pay",{"pay_mode":"upi","discount":5},C)
check("pay running bill",st==200 and r["bill"]["status"]=="paid" and r["bill"]["total"]==120,r)
check("pay twice refused",call(f"/api/app/bills/{bill['id']}/pay",{"pay_mode":"cash"},S)[0]==400)
check("table free again",[x for x in call("/api/app/tables",tok=S)[1]["tables"] if x["id"]==t6["id"]][0]["open"] is None)
# QR
tok=t2["qr_token"]
st,q=call(f"/api/qr/cafeone/{tok}"); check("qr menu loads",st==200 and q["table"]==t2["label"] and len(q["items"])==3,q)
check("bad qr token",call("/api/qr/cafeone/0123456789abcdef")[0]==404)
check("plain shop qr refused",call(f"/api/qr/plainone/{tok}")[0]==404)
st,o=call(f"/api/qr/cafeone/{tok}/order",{"lines":[{"item_id":I["Filter Coffee"],"qty":3,"price":1}],"note":"no sugar"})
check("qr order placed, server price used",st==200 and o["total"]==75,o)
st,o2=call(f"/api/qr/cafeone/{tok}/order",{"lines":[{"item_id":I["Rose Milk"],"qty":1}]})
check("other shop's item refused",call(f"/api/qr/cafeone/{tok}/order",{"lines":[{"item_id":999,"qty":1}]})[0]==400)
check("status pending",call(f"/api/qr/status/{o['token']}")[1]["order"]["status"]=="pending")
orders=call("/api/app/qr-orders",tok=C)[1]["orders"]; check("staff see 2 pending",len([x for x in orders if x["status"]=="pending"])==2)
check("table shows qr pending",[x for x in call("/api/app/tables",tok=S)[1]["tables"] if x["id"]==t2["id"]][0]["qr_pending"]==2)
oid=[x for x in orders if x["total"]==75][0]["id"]; oid2=[x for x in orders if x["total"]==50][0]["id"]
st,r=call(f"/api/app/qr-orders/{oid}/accept",{},C); check("accept adds to table bill",st==200 and r["bill"]["subtotal"]==75 and r["bill"]["table_id"]==t2["id"],r)
check("accept twice refused",call(f"/api/app/qr-orders/{oid}/accept",{},S)[0]==400)
check("other shop can't accept",call(f"/api/app/qr-orders/{oid2}/accept",{},P)[0]==400)
call(f"/api/app/qr-orders/{oid2}/reject",{},C)
check("customer sees accepted",call(f"/api/qr/status/{o['token']}")[1]["order"]["status"]=="accepted")
check("customer sees rejected",call(f"/api/qr/status/{o2['token']}")[1]["order"]["status"]=="rejected")
check("qr note reached kitchen",any(l["note"]=="no sugar" for x in call("/api/app/kitchen",tok=S)[1]["tickets"] for l in x["lines"]))
# counter bill + edit
st,r=call("/api/app/bills",{"lines":[{"item_id":I["Rose Milk"],"qty":1}],"order_type":"takeaway","pay_mode":"cash"},S); cb=r["bill"]
check("counter bill paid",cb["status"]=="paid" and cb["total"]==50)
check("edit needs owner password",call(f"/api/app/bills/{cb['id']}/edit",{"owner_password":"x","lines":[]},C)[0]==403)
st,r=call(f"/api/app/bills/{cb['id']}/edit",{"owner_password":"owner123","lines":[{"item_id":I["Rose Milk"],"qty":2},{"item_id":I["Veg Puff"],"qty":1}],"reason":"added puff","diff_mode":"upi"},C)
check("edit up: collect 80 by UPI",st==200 and r["difference"]==80 and r["bill"]["total"]==130,r)
st,r=call(f"/api/app/bills/{cb['id']}/edit",{"owner_password":"owner123","lines":[{"item_id":I["Rose Milk"],"qty":1}],"reason":"puff returned","diff_mode":"upi"},S)
check("edit down: refund 80",st==200 and r["difference"]==-80 and r["bill"]["total"]==50,r)
# cancel the running QR table bill
check("cancel running bill",call(f"/api/app/bills/{r['bill']['id'] if False else call('/api/app/tables',tok=S)[1]['tables'][1]['open']['id']}/cancel",{"owner_password":"owner123","reason":"walked out"},S)[0]==200)
check("cancelled items leave kitchen",call("/api/app/kitchen",tok=S)[1]["tickets"]==[])
rep=call("/api/app/day-report",tok=S)[1]["report"]
check("report totals",rep["bills"]==2 and rep["sales"]==170 and rep["upi"]==120 and rep["cash"]==50 and rep["cancelled"]==1,rep)
check("report items",{i["name"]:i["qty"] for i in rep["items"]}=={"Rose Milk":3,"Filter Coffee":1},rep["items"])
st,csv=call("/api/app/day-report.csv",tok=S,raw=True); check("csv download",st==200 and "Total sales,170" in csv,csv[:200])
call(f"/api/app/tables/{t1['id']}/add",{"lines":[{"item_id":I["Rose Milk"],"qty":1}]},S)
check("close refused with running bill",call("/api/app/day-close",{},S)[0]==409)
check("cashier can't close",call("/api/app/day-close",{"force":True},C)[0]==403)
st,r=call("/api/app/day-close",{"force":True},S); check("close anyway",st==200 and r["report"]["closed"] is not None,r)
check("boot shows summary",call("/api/app/boot",tok=S)[1]["today"]["sales"]==170)
check("plain shop untouched",call("/api/app/day-report",tok=P)[1]["report"]["bills"]==0)
print("\n%d failed"%fails); sys.exit(1 if fails else 0)
