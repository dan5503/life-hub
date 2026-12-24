# Writes "Send to Life Hub", the iPhone shortcut that sends open reminders (and completes the ones ticked in the app), notes in the "Life Hub" folder, events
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

def answer(of, name):
    return ref(s.action('is.workflow.actions.getvalueforkey', WFInput=of, WFDictionaryKey=name), 'Dictionary Value')
def reminder(of):
    return ['Reminder: ', of('Title'), '\nDue: ', of('Due Date'), '\nMade: ', of('Creation Date')]

found = s.action('is.workflow.actions.filter.reminders', WFContentItemFilter={'WFSerializationType': 'WFContentPredicateTableTemplate', 'Value': {
    'WFActionParameterFilterPrefix': 1, 'WFContentPredicateBoundedDate': False,
    'WFActionParameterFilterTemplates': [{'Property': 'Is Completed', 'Operator': 4, 'Removable': True, 'Values': {'Bool': False}}]}})
loop = s.repeat_each(ref(found, 'Reminders'))
s.action('is.workflow.actions.gettext', WFTextActionText=text(*reminder(item)))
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
    WFJSONValues={'back': 'yes', 'text': text(ref(reminders), '\n', variable('Chosen notes'))})
said = answer(ref(sent), 'message')

# Reminders ticked in the app are marked complete here. The server sends back their own words, and only for ones it can
# tell apart. Nothing else about a reminder is ever changed, and none is deleted.
finish = s.action('is.workflow.actions.gettext', WFTextActionText=text(answer(ref(sent), 'finish')))
loop = s.repeat_each(ref(found, 'Reminders'))
one = s.action('is.workflow.actions.gettext', WFTextActionText=text(*reminder(item)))
only = s.if_(ref(finish, 'Text'), 'contains', text(ref(one, 'Text')))
s.action('is.workflow.actions.setters.reminders', Mode='Set', WFContentItemPropertyName='Is Completed', WFReminderContentItemIsCompleted=True, WFInput=repeat_item())
s.end_if(only)
s.end_repeat_each(loop)

# Tasks made in the app can become reminders too. The server sends none for now, so this waits until it does.
loop = s.repeat_each(answer(ref(sent), 'add'))
task, title, when = [s.action('is.workflow.actions.gettext', WFTextActionText=text(answer(repeat_item(), name))) for name in ('id', 'title', 'when')]
for timed in (True, False):
    only = s.if_(ref(when, 'Text'), 'contains' if timed else 'does_not_contain', ':')
    new = s.action('is.workflow.actions.addnewreminder', WFCalendarItemTitle=text(ref(title, 'Text')),
        **({'WFAlertEnabled': 'Alert', 'WFAlertCondition': 'At Time', 'WFAlertCustomTime': text(ref(when, 'Text'))} if timed else {'WFAlertEnabled': 'No Alert'}))
    one = s.action('is.workflow.actions.gettext', WFTextActionText=text('Task: ', ref(task, 'Text'), '\n', *reminder(lambda name: property_(ref(new, 'New Reminder'), name))))
    s.action('is.workflow.actions.appendvariable', WFVariableName='Made here', WFInput=ref(one, 'Text'))
    s.end_if(only)
s.end_repeat_each(loop)
made = s.action('is.workflow.actions.gettext', WFTextActionText=text(variable('Made here')))
only = s.if_(ref(made, 'Text'), 'contains', 'Task:')
s.action('is.workflow.actions.downloadurl', WFURL=text(SERVER + 'phone?key=', ref(key, 'Text')), WFHTTPMethod='POST', WFHTTPBodyType='JSON',
    WFJSONValues={'back': 'yes', 'added': text(ref(made, 'Text'))})
s.end_if(only)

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
s.action('is.workflow.actions.notification', WFNotificationActionTitle='Life Hub', WFNotificationActionBody=text(said, '\n', ref(shown)))

# Health goes last and on its own, so a problem there can't hold up reminders. The format is the health function's: one
# line per sample in each field, so a whole list goes in at once.
# The iPhone stops a shortcut at the first kind with nothing to read. So daily totals come first, with empty days filled
# in as 0, and the server then says which others to read. Each is sent as soon as it's read, so a stop loses only the rest.
# A limit cuts the samples before they are added up by day, so daily totals have none. Reading one detail of one sample
# takes the phone 15 to 40 ms, so the rest have limits, and the server sets the big ones: it knows what it already has.
def find(kind, days, limit=None, by_day=False):
    rows = [{'Property': 'Type', 'Operator': 4, 'Removable': False, 'Bounded': True, 'Values': {'Enumeration': {'WFSerializationType': 'WFStringSubstitutableState', 'Value': kind}}},
            {'Property': 'Start Date', 'Operator': 1001, 'Removable': True, 'Bounded': True, 'Values': {'Number': days, 'Unit': 16}}]
    found = s.action('is.workflow.actions.filter.health.quantity', **({'WFHKSampleFilteringGroupBy': 'Day', 'WFHKSampleFilteringFillMissing': True} if by_day else {}),
        WFContentItemSortProperty='Start Date', WFContentItemSortOrder='Latest First', **({'WFContentItemLimitEnabled': True, 'WFContentItemLimitNumber': limit} if limit else {}),
        WFContentItemFilter={'WFSerializationType': 'WFContentPredicateTableTemplate', 'Value': {
            'WFActionParameterFilterPrefix': 1, 'WFContentPredicateBoundedDate': False, 'WFActionParameterFilterTemplates': rows}})
    return lambda name: property_(ref(found, 'Health Samples'), name)
def send(body):
    return s.action('is.workflow.actions.downloadurl', WFURL=SERVER + 'health', WFHTTPMethod='POST', ShowHeaders=1, WFHTTPHeaders={'x-key': ref(key, 'Text')},
        WFHTTPBodyType='JSON', WFJSONValues=body)
def tell(*words):
    s.action('is.workflow.actions.notification', WFNotificationActionTitle='Life Hub', WFNotificationActionBody=text(*words))
def group(of):
    return {'start': text(iso(of('Start Date'))), 'value': text(of('Value'))}
def keep(**parts):
    for name, content in parts.items():
        words = s.action('is.workflow.actions.gettext', WFTextActionText=text(content))
        s.action('is.workflow.actions.setvariable', WFVariableName=name, WFInput=ref(words, 'Text'))

got = send({'more': 'all', 'samples': {'steps': group(find('Steps', 8, by_day=True)), 'active_energy': group(find('Active Calories', 8, by_day=True))}})
tell(answer(ref(got), 'message'))
beats, miles = answer(ref(got), 'beats'), answer(ref(got), 'miles')

loop = s.repeat_each(answer(ref(got), 'next'))
kind = s.action('is.workflow.actions.gettext', WFTextActionText=text(repeat_item()))
# Weight is by day too, so a month without any is sent as zeros, which the server drops.
for name, label, how in [('sleep', 'Sleep', {'days': 30, 'limit': 100}), ('resting_heart_rate', 'Resting Heart Rate', {'days': 30, 'limit': 7}),
        ('hrv', 'Heart Rate Variability', {'days': 30, 'limit': 30}), ('exercise', 'Exercise Minutes', {'days': 8, 'by_day': True}), ('weight', 'Weight', {'days': 30, 'by_day': True})]:
    this = s.if_(ref(kind, 'Text'), 'contains', name)
    of = find(label, **how)
    keep(Start=iso(of('Start Date')), Value=of('Value'), End=iso(of('End Date')))
    s.end_if(this)
this = s.if_(ref(kind, 'Text'), 'contains', 'beats')  # heart rate, with distance beside it to tell a run from a lift
of = find('Heart Rate', 7, beats)
keep(Start=iso(of('Start Date')), Value=of('Value'))
of = find('Walking + Running Distance', 7, miles)
keep(**{'Distance start': iso(of('Start Date')), 'Distance value': of('Value'), 'Distance source': of('Source')})
s.end_if(this)
# One step sends them all, so the iPhone asks for permission to send once and not once per kind.
part = lambda name: text(variable(name))
send({'kind': text(ref(kind, 'Text')), 'samples': {'one': {'start': part('Start'), 'value': part('Value'), 'end': part('End')},
    'two': {'start': part('Distance start'), 'value': part('Distance value'), 'source': part('Distance source')}}})
s.end_repeat_each(loop)
tell('All done. Life Hub is up to date.')

out = s.to_plist()
for a in out['WFWorkflowActions']: # iPhones store this Yes as the number 1
    if 'WFReminderContentItemIsCompleted' in a['WFWorkflowActionParameters']: a['WFWorkflowActionParameters']['WFReminderContentItemIsCompleted'] = 1
out['WFWorkflowImportQuestions'] = [{'ActionIndex': 0, 'Category': 'Parameter', 'ParameterKey': 'WFTextActionText', 'DefaultValue': '',
    'Text': 'Paste here. Life Hub already copied your key.'}]
# The daily run. iOS 27 keeps it in the shortcut's own file; whether it's on is each phone's choice. Older ones pass over it.
out['WFWorkflowTriggers'] = [{'WFTriggerIdentifier': 'WFTimeOfDayTrigger', 'WFTriggerUUID': '6B0E1C52-9D3A-4F0B-8C57-2A41D7E3F960',
    'WFTriggerMinimumClientVersion': '5114', 'WFTriggerSerializedParameters': {'WFTimeComponents': {'hour': 21, 'minute': 0}}}]
with open(sys.argv[1], 'wb') as f:
    plistlib.dump(out, f, fmt=plistlib.FMT_XML)
