# Writes "Send to Life Hub", the iPhone shortcut that sends open reminders, notes in the "Life Hub" folder, events
# from chosen calendars and recent health samples to the owner's own hub. It holds no key: the phone asks for it when the shortcut is added. Every run shows what was sent.
# Needs: pip install shortcutkit==3.2.0    Use: python3 make.py out.shortcut
# Then, on a Mac signed in to iCloud: shortcuts sign --mode anyone --input out.shortcut --output "Send to Life Hub.shortcut"
import plistlib, sys
from shortcutkit import Shortcut, current_date, property_, ref, repeat_item, text, variable, where

SERVER = 'https://nsztlfsgtiasgaayxrrq.supabase.co/functions/v1/'
item = lambda name: property_(repeat_item(), name)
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
s.action('is.workflow.actions.gettext', WFTextActionText=text('Reminder: ', item('Title'), '\nDue: ', item('Due Date'), '\nMade: ', item('Creation Date')))
reminders = s.end_repeat_each(loop)

# The iPhone's names for Notes. shortcutkit fills in the action's own name, which iPhones show as "Unknown Action".
notes = s.action('is.workflow.actions.filter.notes', AppIntentDescriptor={'TeamIdentifier': '0000000000', 'BundleIdentifier': 'com.apple.mobilenotes',
    'Name': 'Notes', 'AppIntentIdentifier': 'NoteEntity', 'ActionRequiresAppInstallation': True})
loop = s.repeat_each(ref(notes, 'Note'))
folder = s.action('is.workflow.actions.gettext', WFTextActionText=text(item('Folder')))
only = s.if_(ref(folder, 'Text'), 'contains', 'Life Hub')  # other notes never leave the phone
one = s.action('is.workflow.actions.gettext', WFTextActionText=text('Note: ', item('Name'), '\nMade: ', item('Creation Date'), '\nText: ', item('Body')))
s.action('is.workflow.actions.appendvariable', WFVariableName='Chosen notes', WFInput=ref(one, 'Text'))
s.end_if(only)
s.end_repeat_each(loop)

sent = s.action('is.workflow.actions.downloadurl', WFURL=text(SERVER + 'phone?key=', ref(key, 'Text')), WFHTTPMethod='POST', WFHTTPBodyType='JSON',
    WFJSONValues={'text': text(ref(reminders), '\n', variable('Chosen notes'))})

# Calendars: send only their names, get back the ones to include, then send events from those. The others never leave the phone.
morning = s.action('is.workflow.actions.adjustdate', WFDate=text(current_date()), WFAdjustOperation='Get Start of Day')
until = s.action('is.workflow.actions.adjustdate', WFDate=text(ref(morning, 'Adjusted Date')), WFAdjustOperation='Add',
    WFDuration={'WFSerializationType': 'WFQuantityFieldValue', 'Value': {'Magnitude': '60', 'Unit': 'days'}})
events = s.action('is.workflow.actions.filter.calendarevents', WFContentItemFilter=where(('Start Date', 'is_between', ref(morning, 'Adjusted Date'), ref(until, 'Adjusted Date'))))
wanted = s.action('is.workflow.actions.downloadurl', WFURL=text(SERVER + 'phone?key=', ref(key, 'Text')), WFHTTPMethod='POST', WFHTTPBodyType='JSON',
    WFJSONValues={'calendars': text(property_(ref(events, 'Calendar Events'), 'Calendar'))})
wanted = s.action('is.workflow.actions.gettext', WFTextActionText=text(ref(wanted)))
loop = s.repeat_each(ref(events, 'Calendar Events'))
name = s.action('is.workflow.actions.gettext', WFTextActionText=text('|', item('Calendar'), '|'))
only = s.if_(ref(wanted, 'Text'), 'contains', text(ref(name, 'Text')))
one = s.action('is.workflow.actions.gettext', WFTextActionText=text('Event: ', item('Title'), '\nStarts: ', iso(item('Start Date')), '\nEnds: ', iso(item('End Date')),
    '\nAll day: ', item('Is All Day'), '\nCalendar: ', item('Calendar'), '\nWhere: ', item('Location')))
s.action('is.workflow.actions.appendvariable', WFVariableName='Chosen events', WFInput=ref(one, 'Text'))
s.end_if(only)
s.end_repeat_each(loop)
shown = s.action('is.workflow.actions.downloadurl', WFURL=text(SERVER + 'phone?key=', ref(key, 'Text')), WFHTTPMethod='POST', WFHTTPBodyType='JSON',
    WFJSONValues={'events': text(variable('Chosen events'))})
s.action('is.workflow.actions.notification', WFNotificationActionTitle='Life Hub', WFNotificationActionBody=text(ref(sent), '\n', ref(shown)))

# Health goes last and on its own, so a problem there can't hold up reminders. The format is the health function's: one
# line per sample in each field, so a whole list goes in at once.
# The iPhone stops a shortcut at the first kind with nothing to read. So each search looks back years and keeps only the
# newest few, and only kinds nearly every iPhone and Watch has are sent together. The server then says which others to
# read, and each is sent as soon as it's read.
# A limit cuts the samples before they are added up by day, so daily totals have none. Each sample takes the phone
# 50 to 90 ms, so the rest are kept to about a day of heart rate and a few nights of sleep.
def find(kind, days, limit, by_day=False):
    rows = [{'Property': 'Type', 'Operator': 4, 'Removable': False, 'Bounded': True, 'Values': {'Enumeration': {'WFSerializationType': 'WFStringSubstitutableState', 'Value': kind}}},
            {'Property': 'Start Date', 'Operator': 1001, 'Removable': True, 'Bounded': True, 'Values': {'Number': days, 'Unit': 16}}]
    found = s.action('is.workflow.actions.filter.health.quantity', **({'WFHKSampleFilteringGroupBy': 'Day', 'WFHKSampleFilteringFillMissing': True} if by_day else {}),
        WFContentItemSortProperty='Start Date', WFContentItemSortOrder='Latest First', **({'WFContentItemLimitEnabled': True, 'WFContentItemLimitNumber': limit} if limit else {}),
        WFContentItemFilter={'WFSerializationType': 'WFContentPredicateTableTemplate', 'Value': {
            'WFActionParameterFilterPrefix': 1, 'WFContentPredicateBoundedDate': False, 'WFActionParameterFilterTemplates': rows}})
    return lambda name: property_(ref(found, 'Health Samples'), name)
YEARS = 3650
def send(body):
    return s.action('is.workflow.actions.downloadurl', WFURL=SERVER + 'health', WFHTTPMethod='POST', ShowHeaders=1, WFHTTPHeaders={'x-key': ref(key, 'Text')},
        WFHTTPBodyType='JSON', WFJSONValues=body)
def group(of, source=False):
    return {'start': text(iso(of('Start Date'))), 'value': text(of('Value')), **({'source': text(of('Source'))} if source else {})}

got = send({'more': 'yes', 'samples': {
    'steps': group(find('Steps', 8, None, by_day=True)),
    'active_energy': group(find('Active Calories', 8, None, by_day=True)),
    'heart_rate': group(find('Heart Rate', YEARS, 1500)),
    'distance': group(find('Walking + Running Distance', YEARS, 500), source=True),
}})
said = s.action('is.workflow.actions.getvalueforkey', WFInput=ref(got), WFDictionaryKey='message')
s.action('is.workflow.actions.notification', WFNotificationActionTitle='Life Hub', WFNotificationActionBody=text(ref(said)))

more = s.action('is.workflow.actions.getvalueforkey', WFInput=ref(got), WFDictionaryKey='next')
loop = s.repeat_each(ref(more, 'Dictionary Value'))
kind = s.action('is.workflow.actions.gettext', WFTextActionText=text(repeat_item()))
for name, label, days, limit, by_day in [('exercise', 'Exercise Minutes', 8, None, True), ('sleep', 'Sleep', YEARS, 100, False),
        ('resting_heart_rate', 'Resting Heart Rate', YEARS, 7, False), ('hrv', 'Heart Rate Variability', YEARS, 30, False), ('weight', 'Weight', YEARS, 10, False)]:
    this = s.if_(ref(kind, 'Text'), 'contains', name)
    of = find(label, days, limit, by_day)
    for part, content in [('Start', iso(of('Start Date'))), ('Value', of('Value')), ('End', iso(of('End Date')))]:
        words = s.action('is.workflow.actions.gettext', WFTextActionText=text(content))
        s.action('is.workflow.actions.setvariable', WFVariableName=part, WFInput=ref(words, 'Text'))
    s.end_if(this)
# One step sends them all, so the iPhone asks for permission to send once and not once per kind.
send({'kind': text(ref(kind, 'Text')), 'samples': {'one': {'start': text(variable('Start')), 'value': text(variable('Value')), 'end': text(variable('End'))}}})
s.end_repeat_each(loop)

out = s.to_plist()
out['WFWorkflowImportQuestions'] = [{'ActionIndex': 0, 'Category': 'Parameter', 'ParameterKey': 'WFTextActionText', 'DefaultValue': '',
    'Text': 'Paste here. Life Hub already copied your key.'}]
with open(sys.argv[1], 'wb') as f:
    plistlib.dump(out, f, fmt=plistlib.FMT_XML)
