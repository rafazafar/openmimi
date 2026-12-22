-- Which of the account's calendars to read, as a JSON list of their ids. NULL is its main calendar.
ALTER TABLE calendars ADD COLUMN chosen TEXT;
