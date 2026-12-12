"""
TASK-13, thử nghiệm thăm dò: (1) đối chiếu quyết định của dịch vụ với lúc đo, (2) tách nền, (3) học lại lớp cuối bằng ảnh ngoài vườn.
Không thay model production. Chạy trong backend/ai-service:
    python scripts/ood/explore_accuracy.py <thu_muc_data> <mapping_rules_plantdoc.json>
"""
import sys,json,time,random,logging,numpy as np,pandas as pd,torch,cv2
sys.path[:0]=['.','scripts/ood']; logging.disable(50)
import compare_methods as m; from calibrate_id import ab_split
from PIL import Image; from app.services.predictor import predictor as P
D=sys.argv[1]; names=json.load(open('app/models/class_indices.json',encoding='utf-8')); idx={v:int(k) for k,v in names.items()}
p=m.load(D+'/scores','plantdoc'); R={k.lower().replace('_',' ').strip():v for k,v in json.load(open(sys.argv[2],encoding='utf-8')).items()}
p['true']=p.label.map(lambda s:R.get(s.lower().replace('_',' ').strip())); te=p[p.image.str.startswith('test__')]; u=te[te.true.notna()].copy(); tr=p[p.image.str.startswith('train__')&p.true.notna()&~p.md5.isin(te.md5)]
path=lambda r:f'{D}/plantdoc/{r.label}/{r.image}'
# service consistency
rs=random.Random(1); g=json.load(open('app/models/leaf_gate.json')); w=np.array(g['weights'])
for n in ('indoor','caltech101','plantdoc'):
    d=m.load(D+'/scores',n).sample(100,random_state=1); exp=(m.X(d)@w+g['bias'])<g['threshold']; t=time.time()
    fp=[f'{D}/{n}/{l}/{i}' for l,i in zip(d.label,d.image)]; got=np.array([P.predict(Image.open(f),include_heatmap=False)['is_ood'] for f in fp]); print('service',n,'rejected',got.mean(),'match',(got==exp).mean(),f'{(time.time()-t)*10:.0f}ms/img',flush=True)
acc=lambda pred,t:100*np.mean(np.array(pred)==np.array(t))
print('baseline PlantDoc',len(u),acc(u.top1,u.true))
# background removal (GrabCut proxy)
def cut(f,fill):
    im=cv2.cvtColor(np.array(Image.open(f).convert('RGB').resize((256,256))),cv2.COLOR_RGB2BGR); k=np.zeros((256,256),np.uint8)
    cv2.grabCut(im,k,(13,13,230,230),np.zeros((1,65)),np.zeros((1,65)),4,cv2.GC_INIT_WITH_RECT); fg=(k==1)|(k==3)
    if fg.mean()<.05: fg[:]=True
    im[~fg]=fill; return Image.fromarray(cv2.cvtColor(im,cv2.COLOR_BGR2RGB))
def top(im):
    with torch.no_grad(): return names[str(int(P.model(P.transform(im)[None]).argmax()))]
for nm,fill in (('black',0),('gray',150)): print('grabcut',nm,acc([top(cut(path(r),fill)) for r in u.itertuples()],u.true),flush=True)
# relearn last layer
lab=m.load(D+'/scores','id_lab'); y=lab.label.map(idx).to_numpy(); n=int(.8*len(lab)); perm=torch.randperm(len(lab),generator=torch.Generator().manual_seed(42)).numpy()
F=np.stack(lab.feat.to_numpy()); A,B=ab_split(lab.label.to_numpy(),perm[n:]); ft=np.stack(tr.feat.to_numpy()); yt=tr.true.map(idx).to_numpy(); fe=np.stack(u.feat.to_numpy()); ye=u.true.map(idx).to_numpy()
print('field train imgs',len(tr))
for rep in (0,5,20):
    out=[]
    for seed in (0,1,2):
        torch.manual_seed(seed); i=perm[:n]; X=torch.tensor(np.concatenate([F[i]]+[ft]*rep)); Y=torch.tensor(np.concatenate([y[i]]+[yt]*rep)); fc=torch.nn.Linear(512,38); o=torch.optim.Adam(fc.parameters(),lr=1e-3)
        for e in range(5):
            for b in torch.randperm(len(X)).split(64): o.zero_grad(); torch.nn.functional.cross_entropy(fc(X[b]),Y[b]).backward(); o.step()
        with torch.no_grad(): out.append((acc(fc(torch.tensor(F[B])).argmax(1).numpy(),y[B]),acc(fc(torch.tensor(fe)).argmax(1).numpy(),ye)))
    print('refit fc, field x',rep,'lab/field acc',np.mean(out,0).round(1),flush=True)
