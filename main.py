"""Project entry: sync latest A-share daily data into MySQL on startup."""

from collector.sync import main


if __name__ == "__main__":
    main()
