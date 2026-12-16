from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("accounting", "0001_initial")]
    operations = [
        migrations.AddField(model_name="journalentry", name="source_type",
            field=models.CharField(default="يدوي", max_length=50,
                                   verbose_name="نوع المصدر")),
        migrations.AddField(model_name="journalentry", name="source_id",
            field=models.BigIntegerField(blank=True, null=True,
                                         verbose_name="رقم المصدر")),
    ]
