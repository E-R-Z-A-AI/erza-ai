export const GLOSSARY: Record<string, string[]> = {
  'تقرير': ['report'], 'تقارير': ['report'], 'عرض تقديمي': ['presentation', 'slides', 'deck', 'pptx'], 'شرائح': ['slides', 'presentation'],
  'جدول بيانات': ['spreadsheet', 'xlsx', 'excel'], 'اكسل': ['excel', 'spreadsheet', 'xlsx'], 'وورد': ['word', 'docx', 'document'], 'مستند': ['document', 'docx'],
  'وثيقه': ['document'], 'ملف pdf': ['pdf'], 'تسويق': ['marketing'], 'تسويقيه': ['marketing'], 'حمله': ['campaign'], 'اعلان': ['ad', 'advertising', 'campaign'],
  'اعلانات': ['ad', 'advertising'], 'تصميم': ['design'], 'واجهه': ['ui', 'interface', 'frontend'], 'واجهات': ['ui', 'interface', 'frontend'],
  'اختبار': ['test', 'testing'], 'اختبارات': ['test', 'testing'], 'خطا': ['bug', 'error'], 'اخطاء': ['bug', 'error'], 'عطل': ['bug', 'debug'],
  'مراجعه': ['review', 'audit'], 'تدقيق': ['audit', 'review'], 'تحسين محركات البحث': ['seo'], 'سيو': ['seo'], 'بحث': ['research', 'search'],
  'منافسين': ['competitive', 'competitor', 'competitors'], 'منافس': ['competitive', 'competitor'], 'استراتيجيه': ['strategy'], 'خطه': ['plan', 'roadmap'],
  'خارطه الطريق': ['roadmap'], 'متطلبات': ['requirements', 'prd'], 'شخصيات': ['personas'], 'موقع': ['website', 'web', 'site'], 'صياغه': ['writing', 'wording', 'copy'], 'فقره': ['paragraph', 'writing'], 'بطي': ['slow', 'performance', 'debug'], 'بطيء': ['slow', 'performance', 'debug'], 'متحركه': ['animation', 'motion'], 'موسيقي': ['music', 'audio'], 'وصف منتج': ['product', 'description', 'copy'],
  'قاعده بيانات': ['database', 'sql'], 'استعلام': ['query', 'sql'], 'بيانات': ['data'], 'رسم بياني': ['chart', 'visualization', 'dashboard'], 'مخطط': ['chart', 'diagram'],
  'لوحه معلومات': ['dashboard'], 'ايميل': ['email'], 'بريد': ['email'], 'كتابه': ['writing', 'write'], 'مقال': ['article', 'content', 'writing'], 'محتوي': ['content'],
  'فيديو': ['video'], 'صوره': ['image'], 'صور': ['image', 'images'], 'شعار': ['logo', 'brand'], 'علامه تجاريه': ['brand'], 'متجر': ['store', 'ecommerce', 'storefront'],
  'دفع': ['checkout', 'payment'], 'سلوك': ['behavior'], 'اداء': ['performance'], 'سرعه': ['performance', 'speed'], 'امان': ['security'], 'ثغرات': ['security', 'vulnerability'],
  'ترجمه': ['translation', 'localization'], 'عربي': ['arabic', 'rtl'], 'عربيه': ['arabic', 'rtl'], 'امكانيه الوصول': ['accessibility', 'a11y'],
  'اطلاق': ['launch', 'release'], 'تحليل': ['analysis', 'analyze'], 'اصلاح': ['fix', 'debug'], 'مشروع': ['project'], 'مستودع': ['repository', 'repo', 'git'],
};

export const STOPWORDS = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'from', 'by', 'at', 'as', 'is', 'are', 'be', 'it', 'its', 'this', 'that', 'these', 'those', 'i', 'me', 'my', 'we', 'our', 'you', 'your', 'can', 'could', 'should', 'would', 'please', 'need', 'want', 'make', 'help', 'use', 'using', 'when', 'user', 'skill', 'new', 'some', 'any', 'all', 'about', 'into', 'how', 'what', 'do', 'does', 'not', 'no', 'say', 'tell', 'show', 'give', 'take', 'takes', 'long', 'if', 'than', 'then', 'also', 'such', 'etc', 'will', 'has', 'have', 'file', 'files', 'one', 'out', 'up', 'get', 'set', 'add', 'create', 'من', 'في', 'على', 'الي', 'عن', 'مع', 'هذا', 'هذه', 'ان', 'او', 'و', 'ما', 'لا']);

export const STAGE_WORDS: Record<string, string[]> = {
  explore: ['research', 'analyze', 'analysis', 'explore', 'competitive', 'market', 'discover'],
  plan: ['plan', 'strategy', 'roadmap', 'requirements', 'prd', 'design'],
  build: ['implement', 'build', 'code', 'test', 'debug', 'develop', 'frontend', 'ui'],
  review: ['review', 'audit', 'critique', 'check', 'validate', 'accessibility', 'security'],
  write: ['write', 'writing', 'document', 'report', 'content', 'draft', 'copy', 'docs'],
};
