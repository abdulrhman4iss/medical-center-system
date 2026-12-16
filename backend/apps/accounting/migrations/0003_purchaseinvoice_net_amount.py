import django.core.validators
from django.db import migrations, models
class Migration(migrations.Migration):
    dependencies=[('accounting','0002_journalentry_source')]
    operations=[migrations.AddField(model_name='purchaseinvoice',name='net_amount',field=models.DecimalField(decimal_places=2,default=0,max_digits=18,validators=[django.core.validators.MinValueValidator(0)],verbose_name='الصافي'))]
