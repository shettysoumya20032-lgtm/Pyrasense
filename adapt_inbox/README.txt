Put ONE tracking file here (CSV, TSV, Parquet or JSON) and run, from the folder above:

    .venv\Scripts\python.exe -m ai_engine.adapt_my_data

It needs an animal id, a timestamp, latitude and longitude per row (column names are auto-detected).
The newest file in this folder is used. Files starting with README or TEMPLATE are ignored.
Template: ai_engine\templates\tracking_template.csv
