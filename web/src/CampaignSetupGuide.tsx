export const setupSteps=['basics','fields','source','routing','messaging','assistant','payment','automation','review'] as const;
export type CampaignSetupStep=typeof setupSteps[number];
export type CampaignPaymentWorkflow='NONE'|'TEST'|'LIVE';
type StepState='ready'|'incomplete'|'optional';
type Locale='ar'|'en'|'fr';

export const campaignGuideLabels={
  en:{guide:'Guided campaign setup',all:'Show all settings',back:'Previous step',next:'Next step',skip:'Skip optional step',
    ready:'Complete',incomplete:'Needs setup',optional:'Not required',workflow:'Campaign payment requirement',
    modes:{NONE:'Payment is optional',TEST:'Require a test payment method',LIVE:'Require a live payment method'},
    paySetup:'Open payment setup',automationSetup:'Open automation setup',resume:'Return to campaign setup',
    steps:{basics:'Campaign settings',fields:'Campaign fields',source:'Lead intake',routing:'Lead routing',messaging:'Messaging',
      assistant:'Assistant and knowledge',payment:'Payment',automation:'Automation',review:'Review and activate'}},
  ar:{guide:'إعداد الحملة خطوة بخطوة',all:'إظهار جميع الإعدادات',back:'الخطوة السابقة',next:'الخطوة التالية',skip:'تخطي الخطوة الاختيارية',
    ready:'مكتملة',incomplete:'تحتاج إعدادًا',optional:'غير مطلوبة',workflow:'متطلب الدفع للحملة',
    modes:{NONE:'الدفع اختياري',TEST:'تتطلب وسيلة دفع اختبارية',LIVE:'تتطلب وسيلة دفع حية'},
    paySetup:'فتح إعداد الدفع',automationSetup:'فتح إعداد الأتمتة',resume:'العودة إلى إعداد الحملة',
    steps:{basics:'إعدادات الحملة',fields:'حقول الحملة',source:'استقبال العملاء المحتملين',routing:'توزيع العملاء المحتملين',messaging:'المراسلة',
      assistant:'المساعد والمعرفة',payment:'الدفع',automation:'الأتمتة',review:'المراجعة والتفعيل'}},
  fr:{guide:'Configuration guidée de la campagne',all:'Afficher tous les paramètres',back:'Étape précédente',next:'Étape suivante',skip:'Passer l’étape facultative',
    ready:'Terminée',incomplete:'Configuration requise',optional:'Facultative',workflow:'Exigence de paiement de la campagne',
    modes:{NONE:'Paiement facultatif',TEST:'Exiger un mode de paiement de test',LIVE:'Exiger un mode de paiement réel'},
    paySetup:'Ouvrir les paramètres de paiement',automationSetup:'Ouvrir les automatisations',resume:'Revenir à la configuration de la campagne',
    steps:{basics:'Paramètres',fields:'Champs',source:'Réception des prospects',routing:'Attribution',messaging:'Messagerie',
      assistant:'Assistant et connaissances',payment:'Paiement',automation:'Automatisation',review:'Vérification et activation'}},
} as const;

export function CampaignSetupGuide({locale,current,state,onStep}: {
  locale:Locale;current:CampaignSetupStep;state:Record<CampaignSetupStep,StepState>;onStep:(step:CampaignSetupStep)=>void;
}) {
  const t=campaignGuideLabels[locale],index=setupSteps.indexOf(current);
  const previous=setupSteps[index-1],next=setupSteps[index+1];
  return <section className="panel" data-campaign-guide>
    <h3>{t.steps[current]}</h3>
    <progress className="campaign-guide-progress" aria-label={t.guide} max={setupSteps.length}
      value={setupSteps.filter(step=>state[step]!=='incomplete').length}/>
    <ol className="campaign-steps">{setupSteps.map((step,position)=><li key={step} data-step-state={state[step]} data-current={current===step}>
      <button type="button" className="link" aria-current={current===step ? 'step' : undefined} onClick={()=>onStep(step)}>
        <span className="campaign-step-number" aria-hidden="true">{(position+1).toLocaleString(locale)}</span>{t.steps[step]}
      </button>
      <span className="campaign-step-status">{t[state[step]]}</span>
    </li>)}</ol>
    <div className="actions">
      {previous && <button className="secondary" type="button" onClick={()=>onStep(previous)}>{t.back}</button>}
      {next && <button type="button" onClick={()=>onStep(next)}>{state[current]==='optional' ? t.skip : t.next}</button>}
    </div>
  </section>;
}
