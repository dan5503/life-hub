# Writes "Send to Life Hub", the iPhone shortcut that sends open reminders, and notes in the "Life Hub" folder, to the
# owner's own hub. It holds no key: the phone asks for it when the shortcut is added. Every run shows what was sent.
# Needs: pip install shortcutkit==3.2.0    Use: python3 shortcut/make.py out.shortcut
import plistlib, sys
from shortcutkit import Shortcut, property_, ref, repeat_item, text, variable

FIELD, RECORD = '|~|', '|~~|'  # the same marks as supabase/functions/phone/read.js

def iso(a):
    v = dict(a['Value'])
    v['Aggrandizements'] = [*v.get('Aggrandizements', []), {'Type': 'WFDateFormatVariableAggrandizement', 'WFDateFormatStyle': 'ISO 8601', 'WFISO8601IncludeTime': True}]
    return {**a, 'Value': v}

s = Shortcut('Send to Life Hub', color='Yellow')
key = s.action('is.workflow.actions.gettext', WFTextActionText='')

found = s.action('is.workflow.actions.filter.reminders', WFContentItemFilter={'WFSerializationType': 'WFContentPredicateTableTemplate', 'Value': {
    'WFActionParameterFilterPrefix': 1, 'WFContentPredicateBoundedDate': False,
    'WFActionParameterFilterTemplates': [{'Property': 'Is Completed', 'Operator': 4, 'Removable': True, 'Values': {'Bool': False}}]}})
loop = s.repeat_each(ref(found, 'Reminders'))
r = lambda name: property_(repeat_item(), name)
s.action('is.workflow.actions.gettext', WFTextActionText=text(r('Title'), FIELD, iso(r('Due Date')), FIELD, r('List'), FIELD, r('Notes'), FIELD, iso(r('Creation Date')), FIELD, r('Is Completed'), RECORD))
reminders = s.end_repeat_each(loop)

notes = s.action('is.workflow.actions.filter.notes')
loop = s.repeat_each(ref(notes, 'Note'))
n = lambda name: property_(repeat_item(), name)
folder = s.action('is.workflow.actions.gettext', WFTextActionText=text(n('Folder')))
only = s.if_(ref(folder, 'Text'), 'contains', 'Life Hub')  # other notes never leave the phone
one = s.action('is.workflow.actions.gettext', WFTextActionText=text(n('Name'), FIELD, ref(folder, 'Text'), FIELD, n('Body'), FIELD, iso(n('Creation Date')), RECORD))
s.action('is.workflow.actions.appendvariable', WFVariableName='Chosen notes', WFInput=ref(one, 'Text'))
s.end_if(only)
s.end_repeat_each(loop)

got = s.action('is.workflow.actions.downloadurl', WFURL='https://nsztlfsgtiasgaayxrrq.supabase.co/functions/v1/phone', WFHTTPMethod='POST',
    ShowHeaders=True, WFHTTPHeaders={'x-key': ref(key, 'Text')}, WFHTTPBodyType='JSON',
    WFJSONValues={'reminders': text(ref(reminders)), 'notes': text(variable('Chosen notes'))})
said = s.action('is.workflow.actions.getvalueforkey', WFInput=ref(got), WFDictionaryKey='message')
s.action('is.workflow.actions.notification', WFNotificationActionTitle='Life Hub', WFNotificationActionBody=text(ref(said)))

out = s.to_plist()
out['WFWorkflowImportQuestions'] = [{'ActionIndex': 0, 'Category': 'Parameter', 'ParameterKey': 'WFTextActionText', 'DefaultValue': '',
    'Text': 'Paste your key from Life Hub (Settings, Connect my iPhone).'}]
with open(sys.argv[1], 'wb') as f:
    plistlib.dump(out, f, fmt=plistlib.FMT_XML)
