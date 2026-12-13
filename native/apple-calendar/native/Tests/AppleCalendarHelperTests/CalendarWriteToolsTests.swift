import Foundation
import Testing
@testable import AppleCalendarHelper

@Suite("Calendar write tools")
struct CalendarWriteToolsTests {
    private let store = FakeStore()

    init() {
        store.calendarList = [
            CalendarRecord(id: "work", title: "Work", account: "iCloud", isEditable: true, isSubscribed: false),
            CalendarRecord(id: "home", title: "Home", account: "iCloud", isEditable: true, isSubscribed: false),
            CalendarRecord(id: "holidays", title: "Holidays", account: "Subscribed", isEditable: false, isSubscribed: true),
        ]
    }

    private func call(_ name: String, _ arguments: [String: JSONValue]) throws -> JSONValue {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = shanghai
        let tool = try #require(CalendarService(store: store, calendar: { calendar }).tools.first { $0.name == name })
        return try tool.run(arguments)
    }

    // The preset's `disabledAutoApproveTools` lists these names; a tool that writes without being
    // listed there runs without asking the user.
    @Test
    func onlyTheThreeListedToolsWrite() {
        let writers = CalendarService(store: store).tools.filter { !$0.annotations.readOnlyHint }.map(\.name)
        #expect(writers.sorted() == ["events_create", "events_delete", "events_update"])
    }

    @Test
    func createsAnEventInTheNamedCalendar() throws {
        let result = try call("events_create", [
            "title": "Dentist",
            "start": "2026-12-15T15:00",
            "end": "2026-12-15T16:00",
            "calendar": "Home",
            "location": "Clinic",
            "url": "https://example.com/booking",
            "availability": "free",
            "alarms": [["type": "relative", "minutes": 30], ["type": "absolute", "datetime": "2026-12-15T09:00"]],
        ])
        let created = try #require(store.created.first)
        #expect(created.title == "Dentist")
        #expect(created.start == date("2026-12-15T15:00"))
        #expect(created.end == date("2026-12-15T16:00"))
        #expect(created.calendarID == "home")
        #expect(created.location == "Clinic")
        #expect(created.url == URL(string: "https://example.com/booking"))
        #expect(created.availability == "free")
        #expect(created.alarms == [.relative(minutes: 30), .absolute(date("2026-12-15T09:00"))])
        #expect(result["identifier"] == "new-event")
    }

    // Models write all-day ends both ways: exclusive midnight as in iCalendar, or the last day itself.
    @Test(arguments: [
        ("2026-12-15", "2026-12-15", "2026-12-15T23:59:59"),
        ("2026-12-15", "2026-12-16", "2026-12-15T23:59:59"),
        ("2026-12-15T00:00", "2026-12-16T00:00", "2026-12-15T23:59:59"),
        ("2026-12-15", "2026-12-17", "2026-12-16T23:59:59"),
        ("2026-12-15", "2026-12-16T23:59:59", "2026-12-16T23:59:59"),
    ])
    func anAllDayEventCoversItsWholeDays(start: String, end: String, lastMoment: String) throws {
        _ = try call("events_create", ["title": "Trip", "start": .string(start), "end": .string(end), "isAllDay": true])
        let created = try #require(store.created.first)
        #expect(created.calendarID == "work")
        #expect(created.isAllDay)
        #expect(created.start == date("2026-12-15T00:00"))
        #expect(created.end == date(lastMoment))
    }

    @Test
    func refusesToWriteToAReadOnlyOrUnknownCalendar() {
        #expect(throws: ToolError("Calendar \"Holidays\" does not allow modifications. Nothing was changed.")) {
            try call("events_create", ["title": "Party", "start": "2026-12-15T19:00", "end": "2026-12-15T21:00", "calendar": "Holidays"])
        }
        #expect(throws: ToolError("Unknown calendar: Gym. Available calendars: Holidays, Home, Work")) {
            try call("events_create", ["title": "Run", "start": "2026-12-15T07:00", "end": "2026-12-15T08:00", "calendar": "Gym"])
        }
        #expect(store.created.isEmpty)
    }

    @Test
    func reportsAFailedSaveAsNothingChanged() {
        store.failure = StoreFailure()
        #expect(throws: ToolError("Could not create the event: The calendar is read-only. Nothing was changed.")) {
            try call("events_create", ["title": "Party", "start": "2026-12-15T19:00", "end": "2026-12-15T21:00"])
        }
    }

    @Test
    func rejectsArgumentsItCannotHonorBeforeWriting() {
        let base: [String: JSONValue] = ["title": "Call", "start": "2026-12-15T10:00", "end": "2026-12-15T11:00"]
        #expect(throws: ToolError("Missing argument: title")) {
            try call("events_create", ["start": "2026-12-15T10:00", "end": "2026-12-15T11:00"])
        }
        #expect(throws: ToolError("Invalid argument: end must not be before start")) {
            try call("events_create", base.merging(["end": "2026-12-15T09:00"]) { $1 })
        }
        #expect(throws: ToolError("Invalid argument: url must be an absolute URL")) {
            try call("events_create", base.merging(["url": "booking"]) { $1 })
        }
        #expect(throws: ToolError("Invalid argument: alarm type must be one of relative, absolute")) {
            try call("events_create", base.merging(["alarms": [["type": "proximity"]]]) { $1 })
        }
        #expect(throws: ToolError("Invalid argument: alarm minutes must be an integer")) {
            try call("events_create", base.merging(["alarms": [["minutes": "soon"]]]) { $1 })
        }
        #expect(store.created.isEmpty)
    }

    @Test
    func updatesOnlyTheFieldsGivenAndClearsNulls() throws {
        store.eventsByIdentifier["id-Standup"] = event("Standup", "2026-12-15T09:00", "2026-12-15T09:15")
        _ = try call("events_update", [
            "identifier": "id-Standup",
            "title": "Daily standup",
            "notes": nil,
            "alarms": nil,
            "calendar": "Home",
        ])
        let update = try #require(store.updates.first)
        #expect(update.reference == EventReference(identifier: "id-Standup", occurrenceStart: nil))
        #expect(update.span == .thisEvent)
        #expect(update.changes.title == .set("Daily standup"))
        #expect(update.changes.notes == .clear)
        #expect(update.changes.alarms == .clear)
        #expect(update.changes.location == .keep)
        #expect(update.changes.url == .keep)
        #expect(update.changes.calendarID == "home")
        #expect(update.changes.start == nil && update.changes.end == nil)
    }

    @Test
    func aMisnamedFieldFailsInsteadOfSavingNothing() throws {
        store.eventsByIdentifier["id-Standup"] = event("Standup", "2026-12-15T09:00", "2026-12-15T09:15")
        #expect(throws: ToolError.self) {
            try call("events_update", ["identifier": "id-Standup", "startDate": "2026-12-15T10:00"])
        }
        #expect(store.updates.isEmpty)
    }

    @Test
    func aRecurringEventNeedsTheOccurrenceToChange() throws {
        let series = event("Gym", "2026-12-14T07:00", "2026-12-14T08:00", identifier: "series", isRecurring: true)
        store.eventsByIdentifier["series"] = series
        store.occurrences = [event("Gym", "2026-12-16T07:00", "2026-12-16T08:00", identifier: "series", isRecurring: true)]

        #expect(throws: ToolError("Event series is recurring. Pass occurrence: the start date of the occurrence to change.")) {
            try call("events_update", ["identifier": "series", "title": "Swim"])
        }
        #expect(throws: ToolError("No occurrence of event series starts at 2026-12-17T07:00:00+08:00")) {
            try call("events_update", ["identifier": "series", "occurrence": "2026-12-17T07:00", "title": "Swim"])
        }
        _ = try call("events_update", ["identifier": "series", "occurrence": "2026-12-16T07:00", "span": "futureEvents", "title": "Swim"])
        let update = try #require(store.updates.first)
        #expect(update.reference == EventReference(identifier: "series", occurrenceStart: date("2026-12-16T07:00")))
        #expect(update.span == .futureEvents)
    }

    @Test
    func aDetachedOccurrenceIsAddressedThroughItsSeries() throws {
        store.eventsByIdentifier["series"] = event("Gym", "2026-12-14T07:00", "2026-12-14T08:00", identifier: "series", isRecurring: true)
        store.occurrences = [event("Gym", "2026-12-16T07:30", "2026-12-16T08:30", identifier: "series/RID=123", isRecurring: true)]
        try call("events_delete", ["identifier": "series/RID=123", "start": "2026-12-16T07:30"])
        #expect(store.deletions.first?.reference == EventReference(identifier: "series", occurrenceStart: date("2026-12-16T07:30")))
    }

    @Test
    func movingOneBoundKeepsTheRangeValidAndAllDaySnapped() throws {
        store.eventsByIdentifier["trip"] = event("Trip", "2026-12-15T00:00", "2026-12-16T23:59:59", identifier: "trip", isAllDay: true)
        #expect(throws: ToolError("Invalid argument: end must not be before start")) {
            try call("events_update", ["identifier": "trip", "start": "2026-12-18"])
        }
        _ = try call("events_update", ["identifier": "trip", "end": "2026-12-18"])
        let update = try #require(store.updates.first)
        #expect(update.changes.start == date("2026-12-15T00:00"))
        #expect(update.changes.end == date("2026-12-17T23:59:59"))
    }

    @Test
    func refusesToChangeEventsInReadOnlyCalendars() {
        store.eventsByIdentifier["holiday"] = event("New Year", "2027-01-01", "2027-01-01T23:59:59", identifier: "holiday", calendarID: "holidays", isAllDay: true)
        store.eventsByIdentifier["id-Standup"] = event("Standup", "2026-12-15T09:00", "2026-12-15T09:15")
        let readOnly = ToolError("Calendar \"Holidays\" does not allow modifications. Nothing was changed.")
        #expect(throws: readOnly) { try call("events_update", ["identifier": "holiday", "title": "Party"]) }
        #expect(throws: readOnly) { try call("events_delete", ["identifier": "holiday"]) }
        #expect(throws: readOnly) { try call("events_update", ["identifier": "id-Standup", "calendar": "Holidays"]) }
        #expect(store.updates.isEmpty && store.deletions.isEmpty)
    }

    @Test
    func deletesAnEventAndReportsMissingOnes() throws {
        store.eventsByIdentifier["id-Standup"] = event("Standup", "2026-12-15T09:00", "2026-12-15T09:15")
        let result = try call("events_delete", ["identifier": "id-Standup"])
        #expect(result == ["deleted": true, "identifier": "id-Standup"])
        #expect(store.deletions.first?.span == .thisEvent)
        #expect(throws: ToolError("No event found with identifier gone")) {
            try call("events_delete", ["identifier": "gone"])
        }
    }
}
